import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Album } from '../lib/albums'
import { createImageProcessor } from '../lib/imaging/processor'
import {
  type Photo,
  type TextVisibility,
  attachDisplay,
  deletePhoto,
  listPhotos,
  originalDownloadUrl,
  pathsOf,
  setInSlideshow,
  photoBytes,
  savePlacements,
  signedUrls,
  storePhoto,
  swapPlacements,
  updatePhotoText,
} from '../lib/photos'
import {
  type Story,
  createStory,
  deleteStory,
  listStories,
  updateStory,
} from '../lib/stories'
import { type UploadItem, runUploads } from '../lib/uploads'
import { AlbumQuestions } from './AlbumQuestions'
import { PhotoEditor } from './PhotoEditor'
import { SimilarPhotos } from './SimilarPhotos'
import { Slideshow, ownerSlideshowPhotos } from './Slideshow'
import { SlideshowChoice } from './SlideshowChoice'
import { SoftPhotos } from './SoftPhotos'
import { useModalDialog } from './useModalDialog'
import { useResign } from './useResign'
import { groupSimilar } from '../lib/similarity'
import { mapWithConcurrency } from '../lib/concurrency'
import type { FocusReading } from '../lib/imaging/measure'
import { type FaceReading, findFacesIn, forgetDetector } from '../lib/imaging/faces'
import { type EyeReading, forgetEyeReader, readEyes } from '../lib/imaging/eyes'
import { type BodyReading, findPeopleIn, forgetBodyDetector } from '../lib/imaging/bodies'
import { findSoftPhotos, summariseFaces, summariseFocus } from '../lib/focus'
import { displayRendition } from '../lib/imaging/process'
import { PhotoGallery } from './PhotoGallery'
import { PhotoUploader } from './PhotoUploader'

type AlbumPhotosProps = {
  album: Album
  /**
   * A photo to open in the editor on arrival, from a search result. It opens
   * once the album's photographs have loaded and it is among them; an id that
   * names no photo here opens nothing.
   */
  openPhotoId?: string | null
  /** Called with the photo that should represent the album in the library. */
  onCoverChosen: (photoId: string) => Promise<void>
}

function describe(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export function AlbumPhotos({ album, openPhotoId = null, onCoverChosen }: AlbumPhotosProps) {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [thumbnails, setThumbnails] = useState<Map<string, string>>(new Map())
  // How well each photograph is focused, by photo id, filled in as the readings
  // arrive. A photo missing from this map has not been judged yet.
  const [focusReadings, setFocusReadings] = useState<Map<string, FocusReading>>(new Map())
  // Whether each photograph has anyone in it, by photo id. Displayed and not
  // acted on: this is the first round of judging the subject rather than the
  // frame, and the only album that can say whether the detector finds her son
  // is hers.
  const [faceReadings, setFaceReadings] = useState<Map<string, FaceReading>>(new Map())
  // Eyes are read only in photographs that have a near-identical sibling, since
  // a blink means something only against another frame of the same moment.
  const [eyeReadings, setEyeReadings] = useState<Map<string, EyeReading>>(new Map())
  // Whole people, found and measured for blur in the same photographs, because
  // a child's face at night or across a garden is often too small or too
  // smeared for the face detector to see at all.
  const [bodyReadings, setBodyReadings] = useState<Map<string, BodyReading>>(new Map())
  // The close-ups are object URLs. They are kept for as long as the album is
  // open, because a later reading map still shows the same ones, and released
  // with the album.
  const closeUpsRef = useRef<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [items, setItems] = useState<UploadItem[]>([])
  const [busy, setBusy] = useState(false)
  const [stories, setStories] = useState<Story[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(openPhotoId)
  // The tuning readouts are folded away by default: they are for whoever is
  // tuning the focus check, not for the album. The per-photo numbers follow
  // the fold, so the gallery is clean unless someone has asked to see them.
  const [showReadings, setShowReadings] = useState(false)

  // One worker for the life of the screen rather than one per batch: spinning a
  // worker up costs more than the first photo takes to process.
  const processorRef = useRef<ReturnType<typeof createImageProcessor> | null>(null)

  /**
   * Built on first use rather than in an effect. Someone who taps the button the
   * moment the screen appears can choose a file before effects have run, and a
   * processor that is not there yet meant the upload was dropped in silence.
   */
  function imageProcessor() {
    processorRef.current ??= createImageProcessor()
    return processorRef.current
  }

  // The album and photos as last drawn, for work that finishes after the render
  // that started it. An upload that read the cover from when it began replaced
  // a cover the owner chose while it ran.
  const latest = useRef({ album, photos })
  useLayoutEffect(() => {
    latest.current = { album, photos }
  })

  /**
   * Settles once the album's photos have loaded (true) or could not be (false).
   *
   * Photos chosen before then wait for it. Their positions follow the photos
   * already in the album, and counted from a list that had not arrived yet they
   * took positions that were already taken. Made on first use, not in an
   * effect, because a pick can come before effects have run.
   */
  const ready = useRef<{ promise: Promise<boolean>; settle: (loaded: boolean) => void } | null>(null)
  const loadFailed = useRef(false)

  function albumReady() {
    if (!ready.current) {
      let settle: (loaded: boolean) => void = () => {}
      const promise = new Promise<boolean>((resolve) => {
        settle = resolve
      })
      ready.current = { promise, settle }
    }
    return ready.current
  }

  useEffect(() => {
    return () => {
      processorRef.current?.dispose()
      processorRef.current = null
      forgetDetector()
      forgetEyeReader()
      forgetBodyDetector()
      for (const url of closeUpsRef.current) URL.revokeObjectURL(url)
      closeUpsRef.current.clear()
    }
  }, [])

  /**
   * Signs what the album needs to draw itself: the thumbnail of every photo and
   * the stored image beside it.
   *
   * Both, because a tile on a wide screen is larger than a 400px thumbnail and
   * the browser picks between the two from the `srcset` the gallery writes. One
   * request signs the lot; asking twice would double the round trips for no
   * gain.
   */
  const refreshThumbnails = useCallback(async (current: Photo[]) => {
    const paths = current.flatMap(pathsOf)

    if (paths.length === 0) {
      setThumbnails(new Map())
      return new Map()
    }

    try {
      const urls = await signedUrls(paths)
      setThumbnails(urls)
      return urls
    } catch (caughtError) {
      setError(describe(caughtError, 'Could not load the photo previews.'))
      return null
    }
  }, [])

  /**
   * Signs one photo the moment it is stored, so its tile draws straight away.
   * Waiting for the whole pick left every finished tile blank until the last
   * file was done — the full batch could be many minutes on a phone.
   */
  const addThumbnails = useCallback(async (photo: Photo) => {
    try {
      const urls = await signedUrls(pathsOf(photo))
      setThumbnails((known) => new Map([...known, ...urls]))
    } catch (caughtError) {
      setError(describe(caughtError, 'Could not load the photo previews.'))
    }
  }, [])

  /**
   * Never fails the caller: without the copy the tile still draws from the
   * stored image, exactly as before, and the next open tries again.
   */
  const backfillDisplay = useCallback(async (photo: Photo, stored: Blob) => {
    try {
      const updated = await attachDisplay(photo, await displayRendition(stored))
      setPhotos((current) => current.map((each) => (each.id === updated.id ? updated : each)))
    } catch (caught) {
      console.warn(`No display copy for ${photo.id}:`, caught)
    }
  }, [])

  /**
   * Reads how well each photograph is focused, from the thumbnails the album
   * has already downloaded.
   *
   * Done here, on every album open, rather than stored at upload. Every
   * photograph that predates this feature carries no stored reading, and an
   * album that is already full is exactly the one with something to clean up —
   * so measuring only new uploads would help nobody who needs it. Four at a
   * time, because this is background work: the album is already on screen and
   * the advice appears underneath it a moment later.
   *
   * Two at a time, not more. Each of these is a 2000px download, and the tiles
   * the owner is scrolling through share the same connection; four at once
   * left them drawing in strips on a phone.
   *
   * A photograph uploaded before the grid had its own mid-size copy gets one
   * here, from the bytes already in hand, so its album is slow to draw once
   * rather than every time.
   *
   * The bytes come through the Supabase client rather than by fetching the
   * signed URL the tiles are drawn from. An `<img>` may display a URL that
   * script is not allowed to read, so hand-fetching one is a way for every
   * measurement to fail while every photograph looks perfectly fine.
   */
  const measureFocus = useCallback(async (current: Photo[], isActive: () => boolean) => {
    const measurable = current.filter((photo) => photo.storagePath)
    if (measurable.length === 0) return

    // Everything is inside the catch, including building the processor. A
    // failure out here used to leave the readings empty, which reads on screen
    // exactly like an album where every photograph is fine — the same silence
    // that made this feature undebuggable three times over.
    try {
      const processor = imageProcessor()
      // By hash and time alone, which is all grouping needs; the readings this
      // pass produces only re-rank a group, never change who is in it.
      const grouped = new Set(
        groupSimilar(current).flatMap((group) => group.photos.map((photo) => photo.id)),
      )

      const results = await mapWithConcurrency(measurable, 2, async (photo) => {
        // An album that has closed downloads nothing more.
        if (!isActive()) throw new Error('the album was closed')
        const bytes = await photoBytes(photo.storagePath)

        // The blur reading goes to the worker; finding the faces cannot, and
        // has to happen here. Both read the same downloaded bytes, so the
        // second costs no extra round trip. Sequential rather than parallel
        // because they would otherwise decode the same photograph twice at
        // once, and a phone has only so much memory for bitmaps.
        const blur = await processor.measure(bytes)
        const faces = await findFacesIn(bytes)
        const eyes =
          grouped.has(photo.id) && faces.kind === 'faces'
            ? await readEyes(bytes, faces.boxes)
            : null
        const bodies = grouped.has(photo.id) ? await findPeopleIn(bytes) : null

        if (!photo.displayPath) await backfillDisplay(photo, bytes)

        return { blur, faces, eyes, bodies }
      })

      // Close-ups are object URLs, and only this function knows about them until
      // they are recorded. Recorded here, not inside a state update: React drops
      // updates for an album that has closed, and those URLs were never released.
      const closeUps = results.flatMap((result) =>
        result.status === 'fulfilled'
          ? [
              ...(result.value.eyes?.kind === 'read' ? result.value.eyes.faces : []),
              ...(result.value.bodies?.kind === 'read' ? result.value.bodies.bodies : []),
            ].flatMap((found) => (found.closeUp ? [found.closeUp] : []))
          : [],
      )
      if (!isActive()) {
        for (const url of closeUps) URL.revokeObjectURL(url)
        return
      }
      for (const url of closeUps) closeUpsRef.current.add(url)

      setFocusReadings((known) => {
        const next = new Map(known)
        results.forEach((result, index) => {
          next.set(
            measurable[index].id,
            result.status === 'fulfilled'
              ? result.value.blur
              : { kind: 'failed', detail: describe(result.reason, 'the photo could not be read') },
          )
        })
        return next
      })

      setFaceReadings((known) => {
        const next = new Map(known)
        results.forEach((result, index) => {
          next.set(
            measurable[index].id,
            result.status === 'fulfilled'
              ? result.value.faces
              : { kind: 'unavailable', detail: describe(result.reason, 'the photo could not be read') },
          )
        })
        return next
      })

      setEyeReadings((known) => {
        const next = new Map(known)
        results.forEach((result, index) => {
          const eyes = result.status === 'fulfilled' ? result.value.eyes : null
          if (!eyes) return
          next.set(measurable[index].id, eyes)
        })
        return next
      })

      setBodyReadings((known) => {
        const next = new Map(known)
        results.forEach((result, index) => {
          const bodies = result.status === 'fulfilled' ? result.value.bodies : null
          if (!bodies) return
          next.set(measurable[index].id, bodies)
        })
        return next
      })
    } catch (caught) {
      if (!isActive()) return
      const detail = describe(caught, 'the focus check could not run')
      setFocusReadings((known) => {
        const next = new Map(known)
        for (const photo of measurable) next.set(photo.id, { kind: 'failed', detail })
        return next
      })
      setFaceReadings((known) => {
        const next = new Map(known)
        for (const photo of measurable) next.set(photo.id, { kind: 'unavailable', detail })
        return next
      })
    }
  }, [backfillDisplay])

  useEffect(() => {
    let active = true

    async function load() {
      setLoading(true)

      try {
        const loaded = await listPhotos(album.id)
        if (!active) return

        loadFailed.current = false
        setPhotos(loaded)
        setError(null)
        await refreshThumbnails(loaded)
        if (!active) return

        // Deliberately not awaited: the album is drawable now, and the focus
        // advice is worth none of that wait.
        void measureFocus(loaded, () => active)
      } catch (caughtError) {
        loadFailed.current = true
        if (active) setError(describe(caughtError, 'Could not load this album’s photos.'))
      } finally {
        if (active) setLoading(false)
      }
    }

    void load()

    return () => {
      active = false
    }
  }, [album.id, measureFocus, refreshThumbnails])

  // After the render that drew the loaded photos, so a waiting pick reads them.
  useEffect(() => {
    if (!loading) albumReady().settle(!loadFailed.current)
  }, [loading])

  useResign(async () => (await refreshThumbnails(latest.current.photos)) !== null)

  // Story notes load on their own, keyed on which photos are on screen. They are
  // the secondary half of this screen: making the pictures wait on them would
  // hold an album shut over text that is not shown until a photo is chosen, and
  // a failure to read them is not a reason to say the album could not open.
  const photoIds = photos.map((photo) => photo.id).join(',')

  useEffect(() => {
    let active = true
    const ids = photoIds ? photoIds.split(',') : []

    if (ids.length === 0) {
      setStories([])
      return
    }

    listStories(ids)
      .then((loaded) => {
        if (active) setStories(loaded)
      })
      .catch(() => {
        if (active) setStories([])
      })

    return () => {
      active = false
    }
  }, [photoIds])

  /**
   * Picks made while earlier ones are still uploading join them rather than
   * replacing them. Android's photo picker stops at 100 a pick, so a large
   * album always arrives in several, and the second often comes mid-upload.
   *
   * Each pick waits for the one before it, so at most UPLOAD_CONCURRENCY
   * photographs are ever decoded at once: two picks side by side would double
   * the memory a phone has to find. Positions are reserved at the moment of the
   * pick, from `nextSortOrder`, because photos still in flight are not yet in
   * `photos` and counting only those would hand the same places out twice.
   */
  const session = useRef({
    queue: Promise.resolve(),
    pending: 0,
    nextSortOrder: 0,
    base: [] as Photo[],
    added: [] as Photo[],
  })

  async function handleFiles(files: File[]) {
    const processor = imageProcessor()
    const current = session.current
    const joining = current.pending > 0

    const requests = files.map((file) => ({ id: crypto.randomUUID(), file }))
    const waiting = requests.map((request) => ({
      id: request.id,
      fileName: request.file.name,
      status: 'waiting' as const,
      error: null,
      detail: null,
      permanent: false,
    }))

    setItems((shown) => (joining ? [...shown, ...waiting] : waiting))
    setBusy(true)
    setError(null)

    current.pending += 1
    let refused = false
    try {
      if (!(await albumReady().promise)) {
        refused = true
        setItems((shown) => shown.filter((item) => !requests.some((request) => request.id === item.id)))
        setError('This album’s photos did not load, so new ones cannot be placed in it yet. Reload the page and try again.')
      } else {
        const known = latest.current.photos
        if (!joining) {
          current.base = known
          current.added = []
        }

        // The highest position, not the count: after a deletion the count is
        // already taken by the photograph that is now last.
        const firstSortOrder = Math.max(
          joining ? current.nextSortOrder : 0,
          ...known.map((photo) => photo.sortOrder + 1),
        )
        current.nextSortOrder = firstSortOrder + files.length

        // Chained from the previous pick settling, not succeeding, so one that
        // went wrong cannot stop every pick after it from starting.
        current.queue = current.queue.catch(() => undefined).then(() =>
          runUploads(album.id, requests, firstSortOrder, {
            processor,
            store: storePhoto,
            onItemChange: (item) =>
              setItems((shown) =>
                shown.map((existing) => (existing.id === item.id ? item : existing)),
              ),
            onPhoto: (photo) => {
              current.added.push(photo)
              setPhotos((shown) => [...shown, photo].sort((a, b) => a.sortOrder - b.sortOrder))
              void addThumbnails(photo)
            },
          }),
        )
        await current.queue
      }
    } finally {
      current.pending -= 1
    }

    // Only the last pick to finish speaks for the session: an earlier one
    // saying "done" while photographs are still uploading is the fault this
    // replaced.
    if (current.pending > 0) return

    setBusy(false)

    const added = current.added
    if (refused || added.length === 0) return

    const all = [...current.base, ...added].sort((a, b) => a.sortOrder - b.sortOrder)

    // The first photograph in an album that has none becomes its cover, so the
    // library card shows the album rather than a bare title. An album that
    // already has a cover keeps it, including one chosen while this upload ran:
    // this is a default, not a rule about which photo represents the album.
    if (!latest.current.album.coverPhotoId && all[0]) {
      try {
        await onCoverChosen(all[0].id)
      } catch {
        // The photos are safely stored either way, and the library falls back to
        // the same card it has always shown. Reporting a failed cover here would
        // read as though the upload itself had gone wrong.
      }
    }
  }

  function replacePhoto(updated: Photo) {
    setPhotos((current) =>
      current.map((photo) => (photo.id === updated.id ? updated : photo)),
    )
  }

  /**
   * Shown at once and written after; put back as it was if the write fails, so
   * the boxes never claim a choice the database refused.
   */
  async function handleSlideshowChoice(ids: string[], inSlideshow: boolean) {
    const before = new Map(photos.map((photo) => [photo.id, photo.inSlideshow]))
    const chosen = new Set(ids)
    setPhotos((current) =>
      current.map((photo) => (chosen.has(photo.id) ? { ...photo, inSlideshow } : photo)),
    )
    try {
      await setInSlideshow(ids, inSlideshow)
    } catch (caught) {
      setPhotos((current) =>
        current.map((photo) =>
          chosen.has(photo.id)
            ? { ...photo, inSlideshow: before.get(photo.id) ?? photo.inSlideshow }
            : photo,
        ),
      )
      throw caught
    }
  }

  async function handleSaveText(
    photoId: string,
    patch: Parameters<typeof updatePhotoText>[1],
  ) {
    replacePhoto(await updatePhotoText(photoId, patch))
  }

  async function handleAddStory(
    photoId: string,
    input: { body: string; visibility: TextVisibility },
  ) {
    const story = await createStory({ photoId, ...input })
    setStories((current) => [...current, story])
  }

  async function handleEditStory(
    id: string,
    patch: { body?: string; visibility?: TextVisibility },
  ) {
    const story = await updateStory(id, patch)
    setStories((current) => current.map((existing) => (existing.id === id ? story : existing)))
  }

  async function handleDeleteStory(id: string) {
    await deleteStory(id)
    setStories((current) => current.filter((story) => story.id !== id))
  }

  async function handleSwap(index: number, other: number) {
    const placements = swapPlacements(photos, index, other)

    await savePlacements(placements)

    const moved = new Map(placements.map((placement) => [placement.id, placement.sortOrder]))
    setPhotos((current) =>
      current
        .map((photo) => ({ ...photo, sortOrder: moved.get(photo.id) ?? photo.sortOrder }))
        .sort((one, two) => one.sortOrder - two.sortOrder),
    )
  }

  /**
   * Removes photographs one after another, then updates the screen and the cover once.
   *
   * Sequential rather than parallel: each delete removes rows and then storage
   * objects, and a failure partway through should leave the rest of the album
   * alone rather than half-applied across several photographs at once. The
   * screen and the cover are settled once, from everything that went: settled
   * per photograph, each step started from the list as it was before the first,
   * so a second removal put the first back as a broken tile, and the cover went
   * to the next photo in line even when that photo was being removed too.
   */
  async function removePhotos(chosen: Photo[]) {
    const gone = new Set<string>()
    try {
      for (const photo of chosen) {
        await deletePhoto(photo)
        gone.add(photo.id)
      }
    } finally {
      if (gone.size > 0) {
        setPhotos((current) => current.filter((existing) => !gone.has(existing.id)))
        setStories((current) => current.filter((story) => !gone.has(story.photoId)))
        setSelectedId(null)

        // The foreign key nulls the album's cover when its photo goes, which would
        // leave a full album showing an empty card. Hand the job to the next photo
        // rather than making the owner notice and fix it.
        const { album: now, photos: shown } = latest.current
        const next = shown.find((existing) => !gone.has(existing.id))
        if (now.coverPhotoId && gone.has(now.coverPhotoId) && next) {
          try {
            await onCoverChosen(next.id)
          } catch {
            // The photo is gone either way; the card falls back to its placeholder.
          }
        }
      }
    }
  }

  const selectedIndex = photos.findIndex((photo) => photo.id === selectedId)
  const selected = selectedIndex === -1 ? null : photos[selectedIndex]

  // Over the album rather than below it. Inline, the editor landed under a grid
  // that can be several screens long, so choosing a photo on a phone looked
  // like nothing had happened.
  // Not before loading ends: the dialog is only in the page once it has, and a
  // photo chosen by a search result is selected while it is still loading. Asked
  // to open before it exists, the dialog never opened at all.
  const editorDialog = useModalDialog(Boolean(selected) && !loading)

  // Recomputed from the photos themselves, so removing one re-groups the rest
  // without another round trip.
  const similarGroups = groupSimilar(photos)

  // Blurred photographs that no group already speaks for. Grouped ones are
  // handled a section above, where there is something to compare them against.
  const softPhotos = findSoftPhotos(photos, focusReadings, similarGroups)

  // Temporary, and said so in the interface: the softest reading is the one
  // number that would settle whether the threshold is wrong, and it is only
  // obtainable from a real album. It comes out once that is settled.
  const focusSummary = summariseFocus(photos, focusReadings)

  // Temporary, with the line below. The one question this round exists to
  // answer: does the detector find the people in her album at all?
  const faceSummary = summariseFaces(photos, faceReadings)

  const hasReadings =
    focusSummary.measured + focusSummary.failed + focusSummary.unjudgeable > 0 ||
    faceSummary.withFaces + faceSummary.withoutFaces + faceSummary.unavailable > 0
  const readingTrouble = focusSummary.failed > 0 || faceSummary.unavailable > 0

  /**
   * One reading per photograph, for the tile it belongs to.
   *
   * Temporary, with the tuning line below. A sorted list of readings cannot
   * answer the only question that matters — what does the blurred one read? —
   * because it does not say which picture each number came from.
   */
  const focusNotes = useMemo(() => {
    const notes = new Map<string, string>()

    for (const photo of photos) {
      const reading = focusReadings.get(photo.id)
      if (!reading) continue

      const blur =
        reading.kind === 'measured'
          ? (reading.blur?.toFixed(2) ?? 'no reading')
          : reading.kind === 'unjudgeable'
            ? 'no edges'
            : 'unread'

      // Which photograph each outcome belongs to is the whole value of this
      // badge: a list of results that does not say which picture it came from
      // cannot answer "did it find my son?".
      const face = faceReadings.get(photo.id)
      const who =
        face === undefined
          ? ''
          : face.kind === 'faces'
            ? ` · ${face.boxes.length === 1 ? 'face' : `${face.boxes.length} faces`}`
            : face.kind === 'none'
              ? ' · no face'
              : ' · no detector'

      notes.set(photo.id, `${blur}${who}`)
    }

    return notes
  }, [photos, focusReadings, faceReadings])

  const storyCounts = new Map<string, number>()
  for (const story of stories) {
    storyCounts.set(story.photoId, (storyCounts.get(story.photoId) ?? 0) + 1)
  }

  const empty = !loading && photos.length === 0

  return (
    <>
      {/* An empty album leads with what is true and what to do, then the
          button. Placeholder tiles used to stand in for the photographs and
          read as a page that had failed to load. */}
      {empty && (
        <section className="album-empty" aria-labelledby="album-photos-title">
          <h2 id="album-photos-title">No photos yet</h2>
          <p>Add a few to start this album.</p>
        </section>
      )}

      <PhotoUploader
        items={items}
        busy={busy}
        filled={photos.length > 0}
        onFiles={handleFiles}
        onDismiss={() => setItems([])}
      />

      {error && <p className="form-message error" role="alert">{error}</p>}

      {!empty && (
        <section className="album-canvas" aria-labelledby="album-photos-title">
          {loading ? (
            <p className="library-status" aria-live="polite">Opening this album…</p>
          ) : (
            <>
              <h2 className="visually-hidden" id="album-photos-title">
                {photos.length === 1 ? '1 photo' : `${photos.length} photos`}
              </h2>
              <div className="album-hint-row">
                <p className="album-hint">Choose a photo to add a caption, a story, or alt text.</p>
                <Slideshow
                  photos={ownerSlideshowPhotos(photos, thumbnails)}
                  title={album.title}
                  story={album.story}
                />
              </div>
              <PhotoGallery
                photos={photos}
                thumbnails={thumbnails}
                storyCounts={storyCounts}
                coverPhotoId={album.coverPhotoId}
                selectedId={selectedId}
                onSelect={(photoId) =>
                  setSelectedId((current) => (current === photoId ? null : photoId))
                }
                focusNotes={showReadings ? focusNotes : undefined}
              />
              <SlideshowChoice
                photos={photos}
                thumbnails={thumbnails}
                onChange={handleSlideshowChoice}
              />
              <SimilarPhotos
                groups={similarGroups}
                thumbnails={thumbnails}
                eyes={eyeReadings}
                bodies={bodyReadings}
                onRemove={removePhotos}
              />
              <SoftPhotos
                soft={softPhotos}
                thumbnails={thumbnails}
                onRemove={removePhotos}
              />
              <AlbumQuestions
                albumId={album.id}
                photos={photos}
                thumbnails={thumbnails}
                stories={stories}
                onAnswer={(photoId, note) => handleAddStory(photoId, { body: note, visibility: 'hidden' })}
              />

              {hasReadings && (
                <details
                  className="tuning-readings"
                  open={showReadings}
                  onToggle={(event) => setShowReadings(event.currentTarget.open)}
                >
                  <summary>
                    Technical readings
                    {/* Folded is not the same as silent. If something could not
                        be read, the fold says so, so an album where nothing
                        worked never looks like one with nothing to report. */}
                    {readingTrouble && <span> — some photos could not be checked</span>}
                  </summary>
                  {focusSummary.measured + focusSummary.failed + focusSummary.unjudgeable > 0 && (
                    <p className="album-note focus-unchecked">
                      <strong>Focus check:</strong> read {focusSummary.measured} of{' '}
                      {focusSummary.total}
                      {focusSummary.failed > 0 && `, could not read ${focusSummary.failed}`}
                      {focusSummary.unjudgeable > 0 &&
                        `, too little contrast to judge ${focusSummary.unjudgeable}`}
                      {focusSummary.readings.length > 0 &&
                        `. Readings ${focusSummary.readings.map((one) => one.toFixed(2)).join(', ')}`}
                      {focusSummary.line !== null &&
                        ` — anything over ${focusSummary.line.toFixed(2)} is offered above`}
                      . Each photograph shows how much of its detail survives being blurred again;
                      higher is blurrier. This line is here while the setting is being tuned and will
                      come out afterwards.
                    </p>
                  )}

                  {faceSummary.withFaces + faceSummary.withoutFaces + faceSummary.unavailable > 0 && (
                    <p className="album-note focus-unchecked">
                      <strong>People:</strong> found someone in {faceSummary.withFaces} of{' '}
                      {faceSummary.total}
                      {faceSummary.withoutFaces > 0 &&
                        `, found nobody in ${faceSummary.withoutFaces}`}
                      {faceSummary.unavailable > 0 &&
                        `, and the detector could not run on ${faceSummary.unavailable}`}
                      {faceSummary.detail && ` (${faceSummary.detail})`}
                      {faceSummary.confidences.length > 0 &&
                        `. How sure it was: ${faceSummary.confidences
                          .map((one) => one.toFixed(2))
                          .join(', ')}`}
                      {faceSummary.smallestFace !== null &&
                        `. Smallest face found: ${(faceSummary.smallestFace * 100).toFixed(1)}% of
                         the frame's width — this stops working below about 5%, and a face too
                         blurred to recognise is not found at all`}
                      . Nothing here is acted on yet — no photograph is offered or held back because
                      of it. It is on screen to answer one question before anything is built on it:
                      are the people in these photographs found at all? This line comes out either
                      way.
                    </p>
                  )}
                </details>
              )}

              <dialog
                className="editor-sheet"
                ref={editorDialog}
                aria-label="Photo details"
                onClose={() => setSelectedId(null)}
                onClick={(event) => {
                  if (event.target === editorDialog.current) setSelectedId(null)
                }}
              >
              {selected && (
                <PhotoEditor
                  // Remounting per photo is deliberate: the editor holds a draft,
                  // and carrying one photo's half-typed caption to the next would
                  // be a good way to save it to the wrong picture.
                  key={selected.id}
                  photo={selected}
                  position={selectedIndex + 1}
                  urls={thumbnails}
                  stories={stories.filter((story) => story.photoId === selected.id)}
                  onSave={(patch) => handleSaveText(selected.id, patch)}
                  onAddStory={(input) => handleAddStory(selected.id, input)}
                  onEditStory={handleEditStory}
                  onDeleteStory={handleDeleteStory}
                  isCover={album.coverPhotoId === selected.id}
                  onUseAsCover={() => onCoverChosen(selected.id)}
                  onMoveEarlier={
                    selectedIndex > 0 ? () => handleSwap(selectedIndex, selectedIndex - 1) : null
                  }
                  onMoveLater={
                    selectedIndex < photos.length - 1
                      ? () => handleSwap(selectedIndex, selectedIndex + 1)
                      : null
                  }
                  onDelete={() => removePhotos([selected])}
                  onDownloadOriginal={
                    selected.originalPath
                      ? async () => window.location.assign(await originalDownloadUrl(selected))
                      : null
                  }
                  onClose={() => setSelectedId(null)}
                />
              )}
              </dialog>
            </>
          )}
        </section>
      )}
    </>
  )
}
