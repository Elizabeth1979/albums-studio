import { altSourceFor } from './altDraft'
import { currentOwnerId } from './session'
import { originalDownloadName, originalFormat } from './originals'
import type { ProcessedImage } from './imaging/process'
import { supabase } from './supabase'

export const PHOTO_BUCKET = 'photos'

/** Signed URLs are short-lived on purpose; the bucket itself stays private. */
const SIGNED_URL_TTL_SECONDS = 60 * 60

/** When an open album signs its photos again: five minutes before the links lapse. */
export const RESIGN_AFTER_MS = (SIGNED_URL_TTL_SECONDS - 5 * 60) * 1000

/**
 * Whether a piece of owner-written text is published with the album.
 *
 * Hidden is not a lesser state. A caption written to remember who is in the
 * photograph is worth keeping whether or not it belongs under the picture, and
 * it still feeds search and, later, the story studio.
 */
export const TEXT_VISIBILITIES = ['hidden', 'visible'] as const

export type TextVisibility = (typeof TEXT_VISIBILITIES)[number]

export type Photo = {
  id: string
  storagePath: string
  thumbnailPath: string | null
  /** The grid's mid-size copy. Null until written for an older photograph. */
  displayPath: string | null
  /**
   * The file exactly as it was chosen, for download and print.
   *
   * Null for every photograph uploaded before originals were kept, and for a
   * file of a type or size the bucket does not take. Neither can be filled in
   * later: the bytes were never stored.
   */
  originalPath: string | null
  width: number | null
  height: number | null
  caption: string | null
  captionVisibility: TextVisibility
  alt: string | null
  sortOrder: number
  /**
   * The perceptual hash, as 64 characters of '0' and '1'.
   *
   * Computed in the browser at upload and never sent anywhere: it exists so
   * near-duplicates can be grouped without a model and without a round trip.
   * Null for a photograph uploaded before the column existed.
   */
  phash: string | null
  /** Laplacian variance. Higher is sharper; the scale is arbitrary. */
  sharpness: number | null
  /**
   * When the camera says it was taken: wall-clock local time, no zone.
   *
   * Null for a screenshot, for anything a messaging app has stripped, and for
   * every photograph uploaded before this was read.
   */
  takenAt: string | null
  /** Whether the album's slideshow plays it. On unless the owner left it out. */
  inSlideshow: boolean
}

type PhotoRow = {
  id: string
  storage_path: string
  thumbnail_path: string | null
  display_path: string | null
  original_path: string | null
  width: number | null
  height: number | null
  caption: string | null
  caption_visibility: TextVisibility
  alt: string | null
  sort_order: number
  phash: string | null
  sharpness: number | null
  taken_at: string | null
  in_slideshow?: boolean
}

const PHOTO_COLUMNS =
  'id, storage_path, thumbnail_path, display_path, original_path, width, height, caption, caption_visibility, alt, sort_order, phash, sharpness, taken_at, in_slideshow'

function toPhoto(row: PhotoRow): Photo {
  return {
    id: row.id,
    storagePath: row.storage_path,
    thumbnailPath: row.thumbnail_path,
    displayPath: row.display_path ?? null,
    originalPath: row.original_path ?? null,
    width: row.width,
    height: row.height,
    caption: row.caption,
    captionVisibility: row.caption_visibility,
    alt: row.alt,
    sortOrder: row.sort_order,
    phash: row.phash ?? null,
    sharpness: row.sharpness ?? null,
    takenAt: row.taken_at ?? null,
    // Absent only from a row written before the column existed, which the
    // database itself defaults to on.
    inSlideshow: row.in_slideshow ?? true,
  }
}

/**
 * The stored objects belonging to a set of photos.
 *
 * Storage has no foreign keys to the database, so deleting rows leaves their
 * bytes behind. Anything that removes photos has to collect these first, while
 * the rows still exist to be asked.
 */
export async function photoObjectPaths(albumId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('photos')
    .select('storage_path, thumbnail_path, display_path, original_path')
    .eq('album_id', albumId)

  if (error) throw new Error(error.message)

  return (data ?? []).flatMap((row) => {
    const photo = row as Pick<
      PhotoRow,
      'storage_path' | 'thumbnail_path' | 'display_path' | 'original_path'
    >

    return pathsOf({
      storagePath: photo.storage_path,
      thumbnailPath: photo.thumbnail_path,
      displayPath: photo.display_path,
      originalPath: photo.original_path,
    })
  })
}

/** Every stored object behind one photograph. */
export function pathsOf(
  photo: Pick<Photo, 'storagePath' | 'thumbnailPath' | 'displayPath' | 'originalPath'>,
): string[] {
  return [photo.storagePath, photo.thumbnailPath, photo.displayPath, photo.originalPath].filter(
    (path): path is string => Boolean(path),
  )
}

/**
 * Removes stored bytes. Never throws.
 *
 * Callers reach here after the rows are already gone, so there is nothing left
 * to undo and nothing useful to tell the owner: the album they asked to delete
 * is deleted. A failure here leaves unreferenced objects, which is exactly the
 * state this function exists to prevent — `supabase/checks/orphaned_objects.sql`
 * is how they are found afterwards.
 */
export async function removePhotoObjects(paths: string[]): Promise<void> {
  if (paths.length === 0) return

  try {
    await supabase.storage.from(PHOTO_BUCKET).remove(paths)
  } catch {
    // Deliberately swallowed; see above.
  }
}

/** Empty text is stored as null, so "never written" and "cleared" read alike. */
function trimmedOrNull(value: string): string | null {
  return value.trim() || null
}

/**
 * Saves the owner's own words about one photograph.
 *
 * Only the fields passed are written, so a screen that edits alt text alone
 * cannot blank a caption it never showed. Writing alt text records who wrote it:
 * `'ai'` when it is a suggestion saved word for word (`altDraft` is the
 * suggestion the owner chose to use), `'human'` otherwise, so a human's wording
 * stays distinguishable and is never quietly overwritten.
 */
/**
 * Puts photographs into the album's slideshow or leaves them out, in one write.
 *
 * Only this flag: nothing about the photograph itself changes, and a photograph
 * left out stays in the album for everyone who opens it.
 */
export async function setInSlideshow(ids: string[], inSlideshow: boolean): Promise<void> {
  if (ids.length === 0) return

  const { error } = await supabase
    .from('photos')
    .update({ in_slideshow: inSlideshow })
    .in('id', ids)

  if (error) throw new Error(error.message)
}

export async function updatePhotoText(
  id: string,
  patch: {
    caption?: string
    captionVisibility?: TextVisibility
    alt?: string
    altDraft?: string
  },
): Promise<Photo> {
  const columns: Record<string, unknown> = {}

  if (patch.caption !== undefined) {
    columns.caption = trimmedOrNull(patch.caption)
  }

  if (patch.captionVisibility !== undefined) {
    columns.caption_visibility = patch.captionVisibility
  }

  if (patch.alt !== undefined) {
    const alt = trimmedOrNull(patch.alt)
    columns.alt = alt
    columns.alt_source = altSourceFor(alt, patch.altDraft)
  }

  const { data, error } = await supabase
    .from('photos')
    .update(columns)
    .eq('id', id)
    .select(PHOTO_COLUMNS)
    .single()

  if (error) throw new Error(error.message)

  return toPhoto(data as PhotoRow)
}

export async function listPhotos(albumId: string): Promise<Photo[]> {
  const { data, error } = await supabase
    .from('photos')
    .select(PHOTO_COLUMNS)
    .eq('album_id', albumId)
    .order('sort_order', { ascending: true })
    // Two photos can briefly share a sort order: a reorder swaps two rows in
    // two statements, and something can read between them. Without a tiebreak
    // the album would shuffle on refresh rather than merely being mid-move.
    .order('id', { ascending: true })

  if (error) throw new Error(error.message)

  return (data ?? []).map((row) => toPhoto(row as PhotoRow))
}

/**
 * Deletes one photograph and the bytes behind it.
 *
 * Same order as deleting an album, for the same reason: the row goes first, so
 * a refusal leaves the photo intact rather than showing a broken image.
 */
export async function deletePhoto(photo: Photo): Promise<void> {
  const paths = pathsOf(photo)

  const { error } = await supabase.from('photos').delete().eq('id', photo.id)

  if (error) throw new Error(error.message)

  await removePhotoObjects(paths)
}

/**
 * A photo's new position in its album.
 *
 * Positions are written one statement at a time — PostgREST has no way to make
 * them one transaction — so a failure partway leaves two rows on the same sort
 * order. That is why `listPhotos` breaks ties, and why `swapPlacements` can
 * still move a pair that shares a position.
 */
export type Placement = { id: string; sortOrder: number }

/**
 * The positions that change when the photos at `index` and `other` trade places,
 * in an album listed in order.
 *
 * Normally the pair trade positions and nothing else is touched. Two photos that
 * share a position cannot be moved that way, because trading equal numbers
 * changes nothing; photos added while an album was still loading were given
 * positions already taken, so such pairs exist. Then the album is renumbered in
 * its new order, once, which also clears every other shared position.
 */
export function swapPlacements(photos: readonly Photo[], index: number, other: number): Placement[] {
  const [a, b] = [photos[index], photos[other]]
  if (a.sortOrder !== b.sortOrder) {
    return [
      { id: a.id, sortOrder: b.sortOrder },
      { id: b.id, sortOrder: a.sortOrder },
    ]
  }

  const order = [...photos]
  ;[order[index], order[other]] = [order[other], order[index]]
  return order.flatMap((photo, at) => (photo.sortOrder === at ? [] : [{ id: photo.id, sortOrder: at }]))
}

/** Writes new positions one at a time, stopping at the first that is refused. */
export async function savePlacements(placements: Placement[]): Promise<void> {
  for (const placement of placements) {
    const written = await supabase
      .from('photos')
      .update({ sort_order: placement.sortOrder })
      .eq('id', placement.id)

    if (written.error) throw new Error(written.error.message)
  }
}

/**
 * Signed thumbnail URLs for a scattered set of photos, keyed by photo id.
 *
 * The library shows one photograph per album, so it holds cover ids rather than
 * storage paths. Ids that name no readable row are simply absent from the map,
 * which the caller already has to handle: a cover can be signed successfully and
 * still be missing by the time the browser fetches it.
 */
export async function thumbnailsByPhotoId(ids: string[]): Promise<Map<string, string>> {
  const byId = new Map<string, string>()
  if (ids.length === 0) return byId

  const { data, error } = await supabase
    .from('photos')
    .select('id, thumbnail_path')
    .in('id', ids)

  if (error) throw new Error(error.message)

  const rows = (data ?? []) as { id: string; thumbnail_path: string | null }[]
  const paths = rows
    .map((row) => row.thumbnail_path)
    .filter((path): path is string => Boolean(path))

  const urls = await signedUrls(paths)

  for (const row of rows) {
    const url = row.thumbnail_path ? urls.get(row.thumbnail_path) : undefined
    if (url) byId.set(row.id, url)
  }

  return byId
}

/**
 * Re-exported rather than restated. This was a second declaration of the
 * processor's shape, and every field added to one had to be remembered in the
 * other — which is how it came to be missing two of them. A type import costs
 * nothing at runtime.
 */
export type { ProcessedImage }

/**
 * Object keys start with the owner's uuid because both the Storage policy and
 * a database check constraint require it. Keeping the album in the key as well
 * makes an object's home obvious when looking at the bucket directly.
 */
function objectKey(
  ownerId: string,
  albumId: string,
  id: string,
  suffix = '',
  extension = 'jpg',
): string {
  return `${ownerId}/${albumId}/${id}${suffix}.${extension}`
}

/**
 * Uploads one processed photo and records it.
 *
 * Storage comes first: a row pointing at bytes that were never written would be
 * a broken photo in the album, whereas bytes with no row are invisible and can
 * be swept up later. If the row fails, the uploaded objects are removed so a
 * retry does not leave orphans behind.
 */
export async function storePhoto(input: {
  albumId: string
  image: ProcessedImage
  /** The file as chosen. Kept as the original when `originalFormat` allows. */
  original: File
  sortOrder: number
}): Promise<Photo> {
  const ownerId = await currentOwnerId()
  const id = crypto.randomUUID()
  const storagePath = objectKey(ownerId, input.albumId, id)
  const thumbnailPath = objectKey(ownerId, input.albumId, id, '-thumb')
  const displayPath = objectKey(ownerId, input.albumId, id, DISPLAY_SUFFIX)
  const original = originalFormat(input.original)
  const originalPath = original
    ? objectKey(ownerId, input.albumId, id, '-original', original.extension)
    : null

  const bucket = supabase.storage.from(PHOTO_BUCKET)

  const uploaded = await bucket.upload(storagePath, input.image.full, {
    contentType: 'image/jpeg',
    upsert: false,
  })
  if (uploaded.error) throw new Error(uploaded.error.message)

  // In turn, not at once: each failure has to remove only what came before it.
  const written = [storagePath]
  // The original goes last: it is the largest, so a slow connection has already
  // shown progress on the copies the album needs to draw anything.
  const copies: [string, Blob, string][] = [
    [thumbnailPath, input.image.thumbnail, 'image/jpeg'],
    [displayPath, input.image.display, 'image/jpeg'],
  ]
  if (original && originalPath) copies.push([originalPath, input.original, original.mime])

  for (const [path, blob, contentType] of copies) {
    const uploadedCopy = await bucket.upload(path, blob, { contentType, upsert: false })
    if (uploadedCopy.error) {
      await bucket.remove(written)
      throw new Error(uploadedCopy.error.message)
    }
    written.push(path)
  }

  const { data, error } = await supabase
    .from('photos')
    .insert({
      album_id: input.albumId,
      owner_id: ownerId,
      storage_path: storagePath,
      thumbnail_path: thumbnailPath,
      display_path: displayPath,
      original_path: originalPath,
      mime: 'image/jpeg',
      width: input.image.width,
      height: input.image.height,
      phash: input.image.phash,
      sharpness: input.image.sharpness,
      taken_at: input.image.takenAt,
      sort_order: input.sortOrder,
    })
    .select(PHOTO_COLUMNS)
    .single()

  if (error) {
    // An insert that committed but whose answer was lost looks exactly like a
    // refusal. Ask before removing anything: if the row is there, the photo is
    // saved; if nobody can say, the bytes stay, since an unreferenced object is
    // swept up later while a row with nothing behind it is a broken tile.
    const saved = await supabase
      .from('photos')
      .select(PHOTO_COLUMNS)
      .eq('storage_path', storagePath)
      .maybeSingle()
    if (saved.data) return toPhoto(saved.data as PhotoRow)
    if (!saved.error) await bucket.remove(written)
    throw new Error(error.message)
  }

  return toPhoto(data as PhotoRow)
}

const DISPLAY_SUFFIX = '-display'

/** Short: the link is used the moment it is made, and a copied one should go stale. */
const DOWNLOAD_URL_TTL_SECONDS = 60

/**
 * A link that downloads a photograph's original rather than opening it.
 *
 * Signed on demand, not with the album: an album of originals is gigabytes,
 * and nobody downloads all of them by opening the page.
 */
export async function originalDownloadUrl(photo: Photo): Promise<string> {
  if (!photo.originalPath) throw new Error('This photo has no full-quality original.')

  const { data, error } = await supabase.storage
    .from(PHOTO_BUCKET)
    .createSignedUrl(photo.originalPath, DOWNLOAD_URL_TTL_SECONDS, {
      download: originalDownloadName(photo.originalPath),
    })

  if (error) throw new Error(error.message)
  if (!data?.signedUrl) throw new Error('The download link could not be made.')

  return data.signedUrl
}

/**
 * Gives an older photograph the grid's mid-size copy, from bytes already
 * downloaded, and records it.
 *
 * The key sits beside the stored image so the bucket reads the same for old
 * photographs and new. Upserted because a first attempt can write the bytes
 * and then fail to record them; the second simply writes them again.
 */
export async function attachDisplay(photo: Photo, display: Blob): Promise<Photo> {
  const displayPath = photo.storagePath.replace(/\.jpg$/, `${DISPLAY_SUFFIX}.jpg`)
  if (displayPath === photo.storagePath) throw new Error(`${photo.storagePath} is not a .jpg key.`)

  const uploaded = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(displayPath, display, { contentType: 'image/jpeg', upsert: true })
  if (uploaded.error) throw new Error(uploaded.error.message)

  const { error } = await supabase
    .from('photos')
    .update({ display_path: displayPath })
    .eq('id', photo.id)
  if (error) throw new Error(error.message)

  return { ...photo, displayPath }
}

/**
 * The bytes of one stored object, fetched through the Supabase client.
 *
 * Deliberately not a hand-rolled `fetch` of a signed URL. A signed URL is
 * enough for an `<img>`, which needs no permission to read what it draws, and
 * that is exactly the trap: reading the same URL from script is a cross-origin
 * request with different rules, so images can display perfectly while every
 * attempt to measure them fails silently. Going through the client uses the
 * same authenticated path that already works everywhere else here.
 */
export async function photoBytes(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(PHOTO_BUCKET).download(path)

  if (error) throw new Error(error.message)
  if (!data) throw new Error(`${path} returned no bytes.`)

  return data
}

/**
 * Short-lived URLs for objects in the private bucket, keyed by storage path.
 *
 * Storage mints these only after checking its own policy against the caller's
 * token, so an owner can sign nothing but their own objects. Shared viewers
 * have no token at all and will need trusted server code to sign on their
 * behalf, which is Phase 6's problem rather than this one's.
 */
export async function signedUrls(paths: string[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>()
  if (paths.length === 0) return urls

  const { data, error } = await supabase.storage
    .from(PHOTO_BUCKET)
    .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS)

  if (error) throw new Error(error.message)

  for (const entry of data ?? []) {
    if (entry.signedUrl && entry.path) urls.set(entry.path, entry.signedUrl)
  }

  return urls
}
