import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AlbumPhotos } from './AlbumPhotos'
import type { Album } from '../lib/albums'
import { BLURRED_ENOUGH } from '../lib/focus'
import { DISPLAY_SIZE, FULL_SIZE, THUMBNAIL_SIZE } from '../lib/imaging/process'
import type { Photo } from '../lib/photos'

/**
 * Readings named for what they mean rather than for a number, so that moving
 * the line does not fail tests about ticking boxes and confirming removals.
 */
const SHARP = BLURRED_ENOUGH - 0.06
const BLURRED = BLURRED_ENOUGH + 0.2

const { photosApi, processorApi, createImageProcessor, storiesApi, displayRendition } = vi.hoisted(() => ({
  photosApi: {
    attachDisplay: vi.fn(),
    photoBytes: vi.fn(),
    listPhotos: vi.fn(),
    storePhoto: vi.fn(),
    signedUrls: vi.fn(),
    updatePhotoText: vi.fn(),
    deletePhoto: vi.fn(),
    savePlacements: vi.fn(),
  },
  processorApi: { process: vi.fn(), measure: vi.fn(), dispose: vi.fn() },
  createImageProcessor: vi.fn(),
  displayRendition: vi.fn(),
  storiesApi: {
    listStories: vi.fn(),
    createStory: vi.fn(),
    updateStory: vi.fn(),
    deleteStory: vi.fn(),
  },
}))

vi.mock('../lib/photos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/photos')>()),
  ...photosApi,
}))
vi.mock('../lib/imaging/process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/imaging/process')>()),
  displayRendition,
}))
vi.mock('../lib/stories', () => storiesApi)
vi.mock('../lib/imaging/processor', () => ({ createImageProcessor }))

const album: Album = {
  id: 'album-1',
  title: 'Eilat',
  slug: 'eilat',
  description: null,
  coverPhotoId: null,
  visibility: 'private',
  createdAt: '2026-08-16T20:27:38Z',
  story: null,
  storyDraftId: null,
}

const onCoverChosen = vi.fn()

function renderPhotos(overrides: Partial<Album> = {}) {
  return render(
    <AlbumPhotos album={{ ...album, ...overrides }} onCoverChosen={onCoverChosen} />,
  )
}

function photo(index: number): Photo {
  return {
    id: `photo-${index}`,
    storagePath: `owner/album-1/photo-${index}.jpg`,
    thumbnailPath: `owner/album-1/photo-${index}-thumb.jpg`,
    displayPath: null,
    originalPath: null,
    width: 2000,
    height: 1500,
    caption: null,
    captionVisibility: 'hidden',
    alt: null,
    sortOrder: index,
    phash: null,
    sharpness: null,
    takenAt: null,
    inSlideshow: true,
  }
}

function chooseFiles(names: string[]) {
  const input = screen.getByLabelText('Choose photos')
  const files = names.map((name) => new File(['bytes'], name, { type: 'image/jpeg' }))

  fireEvent.change(input, { target: { files } })
}

beforeEach(() => {
  vi.clearAllMocks()
  createImageProcessor.mockReturnValue(processorApi)
  storiesApi.listStories.mockResolvedValue([])
  onCoverChosen.mockResolvedValue(undefined)
  photosApi.listPhotos.mockResolvedValue([])
  photosApi.signedUrls.mockResolvedValue(new Map())
  displayRendition.mockResolvedValue(new Blob(['display']))
  photosApi.attachDisplay.mockImplementation(async (each: Photo) => ({
    ...each,
    displayPath: each.storagePath.replace('.jpg', '-display.jpg'),
  }))
  // In focus unless a test says otherwise: the advice has to be something a
  // photograph earns, not the default state of an album.
  processorApi.measure.mockResolvedValue({ kind: 'measured', blur: SHARP, edgeWidth: 2, texture: 5 })
  photosApi.photoBytes.mockResolvedValue(new Blob(['thumb']))
  processorApi.process.mockResolvedValue({
    full: new Blob(['full']),
    thumbnail: new Blob(['thumb']),
    display: new Blob(['display']),
    width: 2000,
    height: 1500,
    phash: '0'.repeat(64),
    sharpness: 120,
  })
  photosApi.storePhoto.mockImplementation(async ({ sortOrder }: { sortOrder: number }) =>
    photo(sortOrder),
  )
})

describe('AlbumPhotos', () => {
  it('offers a way in that works without dragging', async () => {
    renderPhotos()

    // A phone has nothing to drag, so the control has to be the file input.
    expect(await screen.findByLabelText('Choose photos')).toBeInTheDocument()
  })

  it('shows an empty album as an empty album', async () => {
    renderPhotos()

    expect(await screen.findByRole('heading', { name: 'No photos yet' })).toBeInTheDocument()
  })

  it('renders photos it loaded, using signed thumbnails', async () => {
    photosApi.listPhotos.mockResolvedValue([photo(0), photo(1)])
    photosApi.signedUrls.mockResolvedValue(
      new Map([
        ['owner/album-1/photo-0-thumb.jpg', 'https://signed/0'],
        ['owner/album-1/photo-1-thumb.jpg', 'https://signed/1'],
      ]),
    )

    const { container } = renderPhotos()

    // Queried through the DOM rather than by role: a photo with no alt text yet
    // is deliberately decorative, so it has no `img` role to find.
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2))
    expect(container.querySelectorAll('img')[0]).toHaveAttribute('src', 'https://signed/0')
    expect(screen.queryByRole('heading', { name: 'No photos yet' })).not.toBeInTheDocument()
  })

  it('offers the stored image beside the thumbnail, so a wide tile is not upscaled', async () => {
    // A tile is roughly a third of a 78rem canvas, which on a retina screen is
    // close to 800 device pixels. Handed only the 400px thumbnail the browser
    // stretched it to twice its size and every album rendered soft.
    photosApi.listPhotos.mockResolvedValue([photo(0)])
    photosApi.signedUrls.mockResolvedValue(
      new Map([
        ['owner/album-1/photo-0-thumb.jpg', 'https://signed/thumb-0'],
        ['owner/album-1/photo-0.jpg', 'https://signed/full-0'],
      ]),
    )

    const { container } = renderPhotos()

    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(1))
    const image = container.querySelectorAll('img')[0]

    expect(image).toHaveAttribute(
      'srcset',
      `https://signed/thumb-0 ${THUMBNAIL_SIZE}w, https://signed/full-0 ${FULL_SIZE}w`,
    )
    expect(image).toHaveAttribute('sizes')

    // Both halves have to be signed for the browser to have a choice at all.
    expect(photosApi.signedUrls).toHaveBeenCalledWith(
      expect.arrayContaining([
        'owner/album-1/photo-0-thumb.jpg',
        'owner/album-1/photo-0.jpg',
      ]),
    )
  })

  it('draws a tile from the mid-size copy when the photograph has one', async () => {
    // Without it a phone takes the 2000px image for every tile: the square crop
    // leaves the 400px thumbnail 300 pixels across, short of what a tile needs.
    photosApi.listPhotos.mockResolvedValue([
      { ...photo(0), displayPath: 'owner/album-1/photo-0-display.jpg' },
    ])
    photosApi.signedUrls.mockResolvedValue(
      new Map([
        ['owner/album-1/photo-0-thumb.jpg', 'https://signed/thumb-0'],
        ['owner/album-1/photo-0-display.jpg', 'https://signed/display-0'],
        ['owner/album-1/photo-0.jpg', 'https://signed/full-0'],
      ]),
    )

    const { container } = renderPhotos()

    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(1))
    const image = container.querySelectorAll('img')[0]

    expect(image).toHaveAttribute('src', 'https://signed/display-0')
    expect(image).toHaveAttribute(
      'srcset',
      `https://signed/thumb-0 ${THUMBNAIL_SIZE}w, https://signed/display-0 ${DISPLAY_SIZE}w, https://signed/full-0 ${FULL_SIZE}w`,
    )
  })

  it('writes the mid-size copy for an older photograph from the bytes it already fetched', async () => {
    const older = photo(0)
    const newer = { ...photo(1), displayPath: 'owner/album-1/photo-1-display.jpg' }
    const stored = new Blob(['stored-0'])
    const copy = new Blob(['display-0'])
    photosApi.listPhotos.mockResolvedValue([older, newer])
    photosApi.photoBytes.mockImplementation(async (path: string) =>
      path === older.storagePath ? stored : new Blob(['stored-1']),
    )
    displayRendition.mockResolvedValue(copy)
    photosApi.attachDisplay.mockImplementation(async (each: Photo) => ({
      ...each,
      displayPath: 'owner/album-1/photo-0-display.jpg',
    }))

    renderPhotos()

    await waitFor(() => expect(photosApi.attachDisplay).toHaveBeenCalledWith(older, copy))
    expect(displayRendition).toHaveBeenCalledTimes(1)
    expect(displayRendition).toHaveBeenCalledWith(stored)
    // One download per photograph: the copy is made from the focus check's bytes.
    expect(photosApi.photoBytes).toHaveBeenCalledTimes(2)
  })

  it('still reports focus when the mid-size copy cannot be written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    photosApi.listPhotos.mockResolvedValue([photo(0)])
    displayRendition.mockRejectedValue(new Error('no canvas'))

    renderPhotos()

    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(photosApi.attachDisplay).not.toHaveBeenCalled()
    expect(screen.queryByText(/could not be read/i)).not.toBeInTheDocument()
    warn.mockRestore()
  })

  it('falls back to the one image it could sign', async () => {
    // Half a pair is still an album worth showing. Without a srcset the browser
    // has nothing to choose between, and offering one anyway would name a URL
    // that does not resolve.
    photosApi.listPhotos.mockResolvedValue([photo(0)])
    photosApi.signedUrls.mockResolvedValue(
      new Map([['owner/album-1/photo-0-thumb.jpg', 'https://signed/thumb-0']]),
    )

    const { container } = renderPhotos()

    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(1))
    const image = container.querySelectorAll('img')[0]

    expect(image).toHaveAttribute('src', 'https://signed/thumb-0')
    expect(image).not.toHaveAttribute('srcset')
  })

  it('shrinks the drop zone once the album holds photographs', async () => {
    // The first screenful belongs to the album. A drop zone with two paragraphs
    // of explanation under it is right for an empty album and wrong for a full
    // one, where it pushed the photographs below the fold.
    photosApi.listPhotos.mockResolvedValue([photo(0)])
    photosApi.signedUrls.mockResolvedValue(
      new Map([['owner/album-1/photo-0-thumb.jpg', 'https://signed/0']]),
    )

    const { container } = renderPhotos()

    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(1))
    expect(container.querySelector('.drop-zone')).toHaveClass('compact')

    // Short, but it still says what leaves the device.
    expect(screen.getByText(/Resized in your browser first/)).toBeInTheDocument()
  })

  it('gives an empty album the full drop zone and no placeholder grid', async () => {
    photosApi.listPhotos.mockResolvedValue([])

    renderPhotos()

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'No photos yet' })).toBeInTheDocument(),
    )
    expect(document.querySelector('.drop-zone')).not.toHaveClass('compact')
    expect(screen.getByText(/Resized in your browser first/)).toBeInTheDocument()
    expect(document.querySelector('.album-canvas')).toBeNull()
  })

  it('keeps the image itself out of the accessibility tree', async () => {
    // The tile is a button now, and the button carries the description. An image
    // that also announced itself would make a screen reader read every photo
    // twice over.
    photosApi.listPhotos.mockResolvedValue([{ ...photo(0), alt: 'The reef at sunset' }])
    photosApi.signedUrls.mockResolvedValue(
      new Map([['owner/album-1/photo-0-thumb.jpg', 'https://signed/0']]),
    )

    const { container } = renderPhotos()

    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(1))
    expect(screen.queryAllByRole('img')).toHaveLength(0)
  })

  it('names a photo by its alt text once the owner has written some', async () => {
    photosApi.listPhotos.mockResolvedValue([{ ...photo(0), alt: 'The reef at sunset' }])
    photosApi.signedUrls.mockResolvedValue(
      new Map([['owner/album-1/photo-0-thumb.jpg', 'https://signed/0']]),
    )

    renderPhotos()

    expect(
      await screen.findByRole('button', { name: 'Edit photo 1: The reef at sunset' }),
    ).toBeInTheDocument()
  })

  it('still tells photos apart before anything has been written', async () => {
    // Position is the only thing that distinguishes two undescribed pictures,
    // so it stays in the name rather than leaving a row of identical buttons.
    photosApi.listPhotos.mockResolvedValue([photo(0), photo(1)])
    photosApi.signedUrls.mockResolvedValue(new Map())
  // In focus unless a test says otherwise: the advice has to be something a
  // photograph earns, not the default state of an album.
  processorApi.measure.mockResolvedValue({ kind: 'measured', blur: SHARP, edgeWidth: 2, texture: 5 })
  photosApi.photoBytes.mockResolvedValue(new Blob(['thumb']))

    renderPhotos()

    expect(await screen.findByRole('button', { name: 'Edit photo 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit photo 2' })).toBeInTheDocument()
  })

  it('reports a failed load', async () => {
    photosApi.listPhotos.mockRejectedValue(new Error('Network unreachable'))

    renderPhotos()

    expect(await screen.findByRole('alert')).toHaveTextContent('Network unreachable')
  })

  it('uploads chosen files and counts them as they land', async () => {
    renderPhotos()
    await screen.findByLabelText('Choose photos')

    chooseFiles(['one.jpg', 'two.jpg'])

    await waitFor(() => expect(photosApi.storePhoto).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Added 2 of 2.')).toBeInTheDocument()
  })

  it('numbers new photos after the ones already in the album', async () => {
    photosApi.listPhotos.mockResolvedValue([photo(0), photo(1)])

    renderPhotos()
    await screen.findByLabelText('Choose photos')

    chooseFiles(['three.jpg'])

    await waitFor(() =>
      expect(photosApi.storePhoto).toHaveBeenCalledWith(
        expect.objectContaining({ albumId: 'album-1', sortOrder: 2 }),
      ),
    )
  })

  it('names a file that could not be uploaded', async () => {
    photosApi.storePhoto.mockRejectedValue(new Error('storage unavailable'))

    renderPhotos()
    await screen.findByLabelText('Choose photos')

    chooseFiles(['one.jpg'])

    expect(await screen.findByText('one.jpg')).toBeInTheDocument()

    // Retries back off for real here, so allow for the full attempt budget.
    const alert = await screen.findByRole('alert', {}, { timeout: 5000 })
    expect(alert).toHaveTextContent('1 photo could not be added.')
    expect(alert).toHaveTextContent('Choosing them again will try once more.')
  })

  it('clears the upload list on request', async () => {
    renderPhotos()
    await screen.findByLabelText('Choose photos')

    chooseFiles(['one.jpg'])
    await screen.findByText('Added 1 of 1.')

    fireEvent.click(screen.getByRole('button', { name: 'Clear this list' }))

    expect(screen.queryByText('Added 1 of 1.')).not.toBeInTheDocument()
  })

  it('numbers after the last photo, not the count, once one has been removed', async () => {
    // Photo 1 was deleted. The count is 2, and position 2 is already taken.
    photosApi.listPhotos.mockResolvedValue([photo(0), photo(2)])

    renderPhotos()
    await screen.findByLabelText('Choose photos')

    chooseFiles(['three.jpg'])

    await waitFor(() =>
      expect(photosApi.storePhoto).toHaveBeenCalledWith(
        expect.objectContaining({ sortOrder: 3 }),
      ),
    )
  })

  it('downloads nothing more for the focus check once the album is closed', async () => {
    const held: Array<() => void> = []
    photosApi.listPhotos.mockResolvedValue([photo(0), photo(1), photo(2), photo(3)])
    photosApi.photoBytes.mockImplementation(
      () => new Promise<Blob>((resolve) => held.push(() => resolve(new Blob(['thumb'])))),
    )

    const view = renderPhotos()
    // Two at a time: the first pair is downloading.
    await waitFor(() => expect(photosApi.photoBytes).toHaveBeenCalledTimes(2))

    view.unmount()
    for (const release of held) release()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(photosApi.photoBytes).toHaveBeenCalledTimes(2)
  })

  it('places photos chosen while the album is still loading after the ones already in it', async () => {
    // The button is on screen before the photos arrive. Counted from the empty
    // list it saw then, a pick took positions 0, 1… that were already taken.
    let arrive: (photos: Photo[]) => void = () => {}
    photosApi.listPhotos.mockReturnValue(new Promise<Photo[]>((resolve) => (arrive = resolve)))

    renderPhotos()
    chooseFiles(['late.jpg'])
    expect(photosApi.storePhoto).not.toHaveBeenCalled()

    arrive([photo(0), photo(1), photo(2)])

    await waitFor(() =>
      expect(photosApi.storePhoto).toHaveBeenCalledWith(expect.objectContaining({ sortOrder: 3 })),
    )
  })

  it('places nothing in an album whose photos did not load, and says so', async () => {
    photosApi.listPhotos.mockRejectedValue(new Error('offline'))

    renderPhotos()
    await screen.findByText('offline')
    chooseFiles(['one.jpg'])

    expect(await screen.findByText(/did not load, so new ones cannot be placed/)).toBeInTheDocument()
    expect(photosApi.storePhoto).not.toHaveBeenCalled()
  })

  describe('choosing more photos while some are still uploading', () => {
    // Android's photo picker stops at 100 a pick, so a large album always
    // arrives in several, and the next pick often comes before the last lands.
    function holdUploads() {
      const held: Array<() => void> = []
      let inFlight = 0
      let mostInFlight = 0

      photosApi.storePhoto.mockImplementation(async ({ sortOrder }: { sortOrder: number }) => {
        inFlight += 1
        mostInFlight = Math.max(mostInFlight, inFlight)
        await new Promise<void>((resolve) => held.push(resolve))
        inFlight -= 1
        return photo(sortOrder)
      })

      return {
        mostInFlight: () => mostInFlight,
        /** Lets the uploads already waiting finish, and no others. */
        releaseHeld: async () => {
          held.splice(0).forEach((release) => release())
          await new Promise((resolve) => setTimeout(resolve, 0))
        },
        releaseAll: async () => {
          while (held.length > 0 || inFlight > 0) {
            held.splice(0).forEach((release) => release())
            await new Promise((resolve) => setTimeout(resolve, 0))
          }
        },
      }
    }

    const names = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => `${prefix}-${index}.jpg`)

    it('keeps the first pick on the list and counts both', async () => {
      const uploads = holdUploads()
      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg'])
      await waitFor(() => expect(photosApi.storePhoto).toHaveBeenCalledTimes(1))
      chooseFiles(['two.jpg', 'three.jpg'])

      expect(screen.getByText('one.jpg')).toBeInTheDocument()
      expect(screen.getByText('Adding 0 of 3…')).toBeInTheDocument()

      await uploads.releaseAll()

      expect(await screen.findByText('Added 3 of 3.')).toBeInTheDocument()
    })

    it('draws each finished photo while the rest are still uploading', async () => {
      const uploads = holdUploads()
      photosApi.signedUrls.mockImplementation(async (paths: string[]) =>
        new Map(paths.map((path) => [path, `https://signed/${path}`])),
      )
      const { container } = renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg'])
      await waitFor(() => expect(photosApi.storePhoto).toHaveBeenCalledTimes(1))
      chooseFiles(['two.jpg'])

      // The first lands; the second is still held.
      await uploads.releaseHeld()

      await waitFor(() =>
        expect(container.querySelector('img')?.getAttribute('src')).toMatch(
          /^https:\/\/signed\/owner\/album-1\/photo-0/,
        ),
      )
      expect(screen.getByText('Adding 1 of 2…')).toBeInTheDocument()

      await uploads.releaseAll()
    })

    it('does not say it has finished while the second pick is still uploading', async () => {
      const uploads = holdUploads()
      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg'])
      await waitFor(() => expect(photosApi.storePhoto).toHaveBeenCalledTimes(1))
      chooseFiles(['two.jpg'])

      // The first pick lands; the second is now held in its place.
      await uploads.releaseHeld()
      await waitFor(() => expect(photosApi.storePhoto).toHaveBeenCalledTimes(2))

      expect(screen.getByText('Adding 1 of 2…')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Clear this list' })).not.toBeInTheDocument()

      await uploads.releaseAll()
      expect(await screen.findByText('Added 2 of 2.')).toBeInTheDocument()
    })

    it('gives every photo its own place in the album', async () => {
      const uploads = holdUploads()
      photosApi.listPhotos.mockResolvedValue([photo(0)])
      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(names('first', 3))
      await waitFor(() => expect(photosApi.storePhoto).toHaveBeenCalled())
      chooseFiles(names('second', 3))
      await uploads.releaseAll()
      await screen.findByText('Added 6 of 6.')

      const orders = photosApi.storePhoto.mock.calls.map(([input]) => input.sortOrder)
      expect([...orders].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    })

    it('never decodes more than four at once across picks', async () => {
      const uploads = holdUploads()
      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(names('first', 6))
      await waitFor(() => expect(photosApi.storePhoto).toHaveBeenCalledTimes(4))
      chooseFiles(names('second', 6))
      await uploads.releaseAll()
      await screen.findByText('Added 12 of 12.')

      expect(uploads.mostInFlight()).toBe(4)
    })
  })

  describe('writing about a photo', () => {
    async function openEditor() {
      photosApi.listPhotos.mockResolvedValue([photo(0), photo(1)])
      photosApi.signedUrls.mockResolvedValue(
        new Map([['owner/album-1/photo-0-thumb.jpg', 'https://signed/0']]),
      )

      renderPhotos()
      fireEvent.click(await screen.findByRole('button', { name: 'Edit photo 1' }))

      return screen.findByRole('heading', { name: 'What do you want to remember?' })
    }

    it('opens an editor for the photo that was chosen', async () => {
      await openEditor()

      expect(screen.getByText('Photo 1')).toBeInTheDocument()
    })

    it('opens the photo a search result pointed at, once the album has loaded', async () => {
      photosApi.listPhotos.mockResolvedValue([photo(0), photo(1)])
      photosApi.signedUrls.mockResolvedValue(new Map())

      render(
        <AlbumPhotos album={album} openPhotoId="photo-1" onCoverChosen={onCoverChosen} />,
      )

      await screen.findByRole('heading', { name: 'What do you want to remember?' })
      expect(screen.getByText('Photo 2')).toBeInTheDocument()
    })

    it('opens nothing for a search result whose photo is not in this album', async () => {
      photosApi.listPhotos.mockResolvedValue([photo(0)])
      photosApi.signedUrls.mockResolvedValue(new Map())

      render(
        <AlbumPhotos album={album} openPhotoId="photo-gone" onCoverChosen={onCoverChosen} />,
      )

      await screen.findByRole('button', { name: 'Edit photo 1' })
      expect(
        screen.queryByRole('heading', { name: 'What do you want to remember?' }),
      ).not.toBeInTheDocument()
    })

    it('closes it again when the same photo is chosen twice', async () => {
      await openEditor()

      fireEvent.click(screen.getByRole('button', { name: 'Edit photo 1' }))

      expect(
        screen.queryByRole('heading', { name: 'What do you want to remember?' }),
      ).not.toBeInTheDocument()
    })

    it('saves the text against the right photo', async () => {
      photosApi.updatePhotoText.mockResolvedValue({ ...photo(1), caption: 'Dinner' })
      await openEditor()

      // Switch to the second photo before saving: the editor is one component
      // reused for whichever photo is open, so it has to write to that one.
      fireEvent.click(screen.getByRole('button', { name: 'Edit photo 2' }))
      fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'Dinner' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() =>
        expect(photosApi.updatePhotoText).toHaveBeenCalledWith(
          'photo-1',
          expect.objectContaining({ caption: 'Dinner' }),
        ),
      )
    })

    it('shows the saved text without reloading the album', async () => {
      photosApi.updatePhotoText.mockResolvedValue({
        ...photo(0),
        alt: 'A table by the sea',
      })
      await openEditor()

      fireEvent.change(screen.getByLabelText('Alt text'), {
        target: { value: 'A table by the sea' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      // The tile takes its name from the alt text, so this is the album seeing
      // the new value rather than the form still holding it.
      expect(
        await screen.findByRole('button', { name: 'Edit photo 1: A table by the sea' }),
      ).toBeInTheDocument()
    })

    it('starts a fresh draft when a different photo is opened', async () => {
      // Otherwise a half-typed caption follows the owner to the next picture and
      // gets saved to the wrong one.
      await openEditor()

      fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'Half a th' } })
      fireEvent.click(screen.getByRole('button', { name: 'Edit photo 2' }))

      expect(screen.getByLabelText('Caption')).toHaveValue('')
    })

    it('adds a story to the open photo', async () => {
      storiesApi.createStory.mockResolvedValue({
        id: 'story-1',
        photoId: 'photo-0',
        body: 'A long day.',
        visibility: 'hidden',
        createdAt: '2026-08-17T10:00:00Z',
      })
      await openEditor()

      fireEvent.change(screen.getByLabelText('Add a story'), {
        target: { value: 'A long day.' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save story' }))

      await waitFor(() =>
        expect(storiesApi.createStory).toHaveBeenCalledWith({
          photoId: 'photo-0',
          body: 'A long day.',
          visibility: 'hidden',
        }),
      )
      expect(await screen.findByText('A long day.')).toBeInTheDocument()
    })

    it('shows each photo only its own stories', async () => {
      storiesApi.listStories.mockResolvedValue([
        {
          id: 'story-1',
          photoId: 'photo-1',
          body: 'Belongs to the second photo.',
          visibility: 'hidden',
          createdAt: '2026-08-17T10:00:00Z',
        },
      ])
      await openEditor()

      expect(screen.queryByText('Belongs to the second photo.')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Edit photo 2' }))
      expect(screen.getByText('Belongs to the second photo.')).toBeInTheDocument()
    })

    it('takes a deleted story off the screen', async () => {
      storiesApi.listStories.mockResolvedValue([
        {
          id: 'story-1',
          photoId: 'photo-0',
          body: 'A long day.',
          visibility: 'hidden',
          createdAt: '2026-08-17T10:00:00Z',
        },
      ])
      storiesApi.deleteStory.mockResolvedValue(undefined)
      await openEditor()

      await screen.findByText('A long day.')
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
      fireEvent.click(screen.getByRole('button', { name: 'Delete for good' }))

      await waitFor(() => expect(screen.queryByText('A long day.')).not.toBeInTheDocument())
    })

    it('opens the album even when the stories cannot be read', async () => {
      // Story notes are the secondary half of this screen. A failure to read
      // them is not a reason to refuse to show the photographs.
      storiesApi.listStories.mockRejectedValue(new Error('timeout'))
      photosApi.listPhotos.mockResolvedValue([photo(0)])

      renderPhotos()

      expect(await screen.findByRole('button', { name: 'Edit photo 1' })).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  describe('showing which photo is open', () => {
    async function openSecondOfThree() {
      photosApi.listPhotos.mockResolvedValue([photo(0), photo(1), photo(2)])
      photosApi.signedUrls.mockResolvedValue(new Map())
  // In focus unless a test says otherwise: the advice has to be something a
  // photograph earns, not the default state of an album.
  processorApi.measure.mockResolvedValue({ kind: 'measured', blur: SHARP, edgeWidth: 2, texture: 5 })
  photosApi.photoBytes.mockResolvedValue(new Blob(['thumb']))

      renderPhotos()
      fireEvent.click(await screen.findByRole('button', { name: /^Edit photo 2/ }))
    }

    it('says which photo is open rather than only tinting it', async () => {
      // A coloured ring is drawn over a photograph, so how visible it is depends
      // on what the photograph contains. Words do not have that problem, and
      // colour alone would fail WCAG 1.4.1 besides.
      await openSecondOfThree()

      expect(screen.getByText('Editing')).toBeInTheDocument()
    })

    it('marks exactly one photo at a time', async () => {
      await openSecondOfThree()

      expect(screen.getAllByText('Editing')).toHaveLength(1)

      fireEvent.click(screen.getByRole('button', { name: /^Edit photo 3/ }))
      expect(screen.getAllByText('Editing')).toHaveLength(1)
    })

    it('drops the mark when the editor is closed', async () => {
      await openSecondOfThree()

      fireEvent.click(screen.getByRole('button', { name: 'Close' }))

      expect(screen.queryByText('Editing')).not.toBeInTheDocument()
    })

    it('tells assistive technology which tile is expanded', async () => {
      await openSecondOfThree()

      expect(screen.getByRole('button', { name: /^Edit photo 2/ })).toHaveAttribute(
        'aria-expanded',
        'true',
      )
      expect(screen.getByRole('button', { name: /^Edit photo 1/ })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
    })
  })

  describe('choosing the album cover', () => {
    /** `name` is matched loosely: a cover's button carries a suffix. */
    async function openEditorFor(name: RegExp, overrides: Partial<Album> = {}) {
      photosApi.listPhotos.mockResolvedValue([photo(0), photo(1)])
      photosApi.signedUrls.mockResolvedValue(new Map())
  // In focus unless a test says otherwise: the advice has to be something a
  // photograph earns, not the default state of an album.
  processorApi.measure.mockResolvedValue({ kind: 'measured', blur: SHARP, edgeWidth: 2, texture: 5 })
  photosApi.photoBytes.mockResolvedValue(new Blob(['thumb']))

      renderPhotos(overrides)
      fireEvent.click(await screen.findByRole('button', { name }))
    }

    it('sets the chosen photo as the cover', async () => {
      await openEditorFor(/^Edit photo 2/)

      fireEvent.click(screen.getByRole('button', { name: 'Use as album cover' }))

      await waitFor(() => expect(onCoverChosen).toHaveBeenCalledWith('photo-1'))
    })

    it('marks the cover in the gallery', async () => {
      // Otherwise the only way to find out which photo the library shows is to
      // open each one in turn.
      await openEditorFor(/^Edit photo 1/, { coverPhotoId: 'photo-0' })

      expect(
        screen.getByRole('button', { name: 'Edit photo 1 (album cover)' }),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Edit photo 2' })).toBeInTheDocument()
    })

    it('does not offer to re-cover the photo that already is', async () => {
      await openEditorFor(/^Edit photo 1/, { coverPhotoId: 'photo-0' })

      expect(
        screen.queryByRole('button', { name: 'Use as album cover' }),
      ).not.toBeInTheDocument()
    })
  })

  describe('reordering and removing photos', () => {
    async function openThree(name: RegExp, overrides: Partial<Album> = {}) {
      photosApi.listPhotos.mockResolvedValue([photo(0), photo(1), photo(2)])
      photosApi.signedUrls.mockResolvedValue(new Map())
  // In focus unless a test says otherwise: the advice has to be something a
  // photograph earns, not the default state of an album.
  processorApi.measure.mockResolvedValue({ kind: 'measured', blur: SHARP, edgeWidth: 2, texture: 5 })
  photosApi.photoBytes.mockResolvedValue(new Blob(['thumb']))
      photosApi.savePlacements.mockResolvedValue(undefined)
      photosApi.deletePhoto.mockResolvedValue(undefined)

      renderPhotos(overrides)
      fireEvent.click(await screen.findByRole('button', { name }))
    }

    it('swaps the chosen photo with the one before it', async () => {
      await openThree(/^Edit photo 2/)

      fireEvent.click(screen.getByRole('button', { name: '← Move earlier' }))

      await waitFor(() =>
        expect(photosApi.savePlacements).toHaveBeenCalledWith([
          { id: 'photo-1', sortOrder: 0 },
          { id: 'photo-0', sortOrder: 1 },
        ]),
      )
    })

    it('reorders the gallery without reloading the album', async () => {
      await openThree(/^Edit photo 2/)

      fireEvent.click(screen.getByRole('button', { name: '← Move earlier' }))

      // photo-1 now sits first, so it is the tile named "photo 1".
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /^Edit photo 1/ })).toHaveAttribute(
          'aria-expanded',
          'true',
        ),
      )
      expect(photosApi.listPhotos).toHaveBeenCalledTimes(1)
    })

    it('offers no way off either end of the album', async () => {
      await openThree(/^Edit photo 1/)

      expect(screen.getByRole('button', { name: '← Move earlier' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Move later →' })).toBeEnabled()
    })

    it('removes a photo and closes the editor', async () => {
      await openThree(/^Edit photo 2/)

      fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }))
      fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))

      await waitFor(() =>
        expect(photosApi.deletePhoto).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'photo-1' }),
        ),
      )
      await waitFor(() =>
        expect(
          screen.queryByRole('heading', { name: 'What do you want to remember?' }),
        ).not.toBeInTheDocument(),
      )
      expect(screen.queryByRole('button', { name: /^Edit photo 3/ })).not.toBeInTheDocument()
    })

    it('hands the cover to another photo when the cover one is removed', async () => {
      // The foreign key nulls the album's cover when its photo goes, which would
      // leave a full album showing an empty card in the library.
      await openThree(/^Edit photo 1/, { coverPhotoId: 'photo-0' })

      fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }))
      fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))

      await waitFor(() => expect(onCoverChosen).toHaveBeenCalledWith('photo-1'))
    })

    it('leaves the cover alone when a different photo is removed', async () => {
      await openThree(/^Edit photo 2/, { coverPhotoId: 'photo-0' })

      fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }))
      fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))

      await waitFor(() => expect(photosApi.deletePhoto).toHaveBeenCalled())
      expect(onCoverChosen).not.toHaveBeenCalled()
    })

    it('takes the removed photo’s stories with it', async () => {
      storiesApi.listStories.mockResolvedValue([
        {
          id: 'story-1',
          photoId: 'photo-1',
          body: 'Belongs to the second photo.',
          visibility: 'hidden',
          createdAt: '2026-08-17T10:00:00Z',
        },
      ])
      await openThree(/^Edit photo 2/)
      await screen.findByText('Belongs to the second photo.')

      fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }))
      fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))

      await waitFor(() =>
        expect(screen.queryByText('Belongs to the second photo.')).not.toBeInTheDocument(),
      )
    })
  })

  describe('photos that are out of focus', () => {
    /** Signs a thumbnail for each photo, so there is something to measure. */
    function albumOf(count: number) {
      const photos = Array.from({ length: count }, (_, index) => photo(index))
      photosApi.listPhotos.mockResolvedValue(photos)
      photosApi.signedUrls.mockResolvedValue(
        new Map(photos.map((one) => [one.thumbnailPath as string, `https://signed/${one.id}`])),
      )
      return photos
    }

    it('offers a lone blurred photograph for removal', async () => {
      // The gap this closes: near-duplicate review can only rank a photograph
      // against its siblings, so a single soft frame was never mentioned.
      albumOf(2)
      // The blurred one is the second: bytes are downloaded per photo, so the
      // stub answers in the order the album asks.
      processorApi.measure.mockResolvedValueOnce({ kind: 'measured', blur: SHARP, edgeWidth: 2, texture: 5 })
      processorApi.measure.mockResolvedValueOnce({ kind: 'measured', blur: BLURRED, edgeWidth: 9, texture: 1 })

      renderPhotos()

      expect(
        await screen.findByRole('heading', { name: 'Photos that look out of focus' }),
      ).toBeInTheDocument()
      expect(await screen.findByLabelText(/Remove photo 2/)).toBeInTheDocument()
      expect(screen.queryByLabelText(/Remove photo 1/)).not.toBeInTheDocument()
    })

    it('measures photographs the album already held, not only new uploads', async () => {
      // The album that prompted this feature was already full. A reading taken
      // at upload time would never reach any of those photographs.
      albumOf(2)

      renderPhotos()

      await waitFor(() => expect(processorApi.measure).toHaveBeenCalledTimes(2))
      // The stored image, not the thumbnail. The thumbnail is a tenfold
      // reduction of what the camera wrote, and blur shrinks with it: a whole
      // album measured there landed within a pixel of itself.
      expect(photosApi.photoBytes).toHaveBeenCalledWith('owner/album-1/photo-0.jpg')
    })

    it('says nothing when every photograph is in focus', async () => {
      albumOf(1)

      renderPhotos()

      await waitFor(() => expect(processorApi.measure).toHaveBeenCalled())
      expect(
        screen.queryByRole('heading', { name: 'Photos that look out of focus' }),
      ).not.toBeInTheDocument()
    })

    it('says nothing about a photograph it could not judge', async () => {
      // Fog, a blank wall, a thumbnail that would not decode: no reading is not
      // the same as a bad one.
      albumOf(1)
      processorApi.measure.mockResolvedValue({ kind: 'unjudgeable' })

      renderPhotos()

      await waitFor(() => expect(processorApi.measure).toHaveBeenCalled())
      expect(
        screen.queryByRole('heading', { name: 'Photos that look out of focus' }),
      ).not.toBeInTheDocument()
    })

    it('says so when a photograph could not be read', async () => {
      // Reading the bytes is the step most likely to fail in a real browser and
      // the one no test could see while failure looked like silence.
      albumOf(1)
      photosApi.photoBytes.mockRejectedValue(new Error('403'))

      renderPhotos()

      expect(await screen.findByText(/could not read 1/)).toBeInTheDocument()
    })

    it('says so when the whole check could not run', async () => {
      // A failure outside the per-photograph loop used to leave the readings
      // empty, which on screen is indistinguishable from an album where every
      // photograph is fine.
      albumOf(2)
      createImageProcessor.mockImplementation(() => {
        throw new Error('no worker')
      })

      renderPhotos()

      expect(await screen.findByText(/could not read 2/)).toBeInTheDocument()
    })

    it('reports every reading it obtained', async () => {
      // The numbers that settle where the line belongs, from a real album
      // rather than a synthetic one.
      albumOf(2)
      processorApi.measure.mockResolvedValueOnce({ kind: 'measured', blur: 0.31, edgeWidth: 2, texture: 5 })
      processorApi.measure.mockResolvedValueOnce({ kind: 'measured', blur: 0.34, edgeWidth: 3, texture: 4 })

      renderPhotos()

      expect(await screen.findByText(/read 2 of 2/)).toBeInTheDocument()
      expect(screen.getByText(/Readings 0\.31, 0\.34/)).toBeInTheDocument()
    })

    it('removes nothing until the owner ticks and then confirms', async () => {
      albumOf(2)
      // The blurred one is the second: bytes are downloaded per photo, so the
      // stub answers in the order the album asks.
      processorApi.measure.mockResolvedValueOnce({ kind: 'measured', blur: SHARP, edgeWidth: 2, texture: 5 })
      processorApi.measure.mockResolvedValueOnce({ kind: 'measured', blur: BLURRED, edgeWidth: 9, texture: 1 })

      renderPhotos()
      fireEvent.click(await screen.findByLabelText(/Remove photo 2/))

      // Ticking is not removing: the confirmation is the second deliberate act.
      expect(photosApi.deletePhoto).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: 'Remove 1 ticked photo' }))
      expect(photosApi.deletePhoto).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Keep them' })).toHaveFocus()

      fireEvent.click(screen.getByRole('button', { name: 'Yes, remove 1 blurred photo' }))

      await waitFor(() =>
        expect(photosApi.deletePhoto).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'photo-1' }),
        ),
      )
    })

    it('removes several at once without bringing any back, and hands the cover on once', async () => {
      // Each removal used to rebuild the grid from the list as it was before the
      // first, so the second put the first back as a broken tile; and the cover
      // went to the next photo in line even when that photo was being removed
      // too, leaving the album with none.
      albumOf(5)
      for (const blur of [BLURRED, BLURRED, SHARP, SHARP, SHARP]) {
        processorApi.measure.mockResolvedValueOnce({ kind: 'measured', blur, edgeWidth: 2, texture: 5 })
      }

      renderPhotos({ coverPhotoId: 'photo-0' })
      fireEvent.click(await screen.findByLabelText(/Remove photo 1/))
      fireEvent.click(screen.getByLabelText(/Remove photo 2/))
      fireEvent.click(screen.getByRole('button', { name: 'Remove 2 ticked photos' }))
      fireEvent.click(screen.getByRole('button', { name: 'Yes, remove 2 blurred photos' }))

      await waitFor(() => expect(photosApi.deletePhoto).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(onCoverChosen).toHaveBeenCalledTimes(1))
      expect(onCoverChosen).toHaveBeenCalledWith('photo-2')
      expect(document.querySelector('img[src="https://signed/photo-0"]')).toBeNull()
      expect(document.querySelector('img[src="https://signed/photo-1"]')).toBeNull()
      expect(document.querySelector('img[src="https://signed/photo-2"]')).not.toBeNull()
    })
  })

  describe('the image processor', () => {
    it('is not built until there is a photo to process', () => {
      // It was built in an effect, and a file chosen before that effect ran was
      // dropped without a word: no upload, no error, nothing on screen. Building
      // it on demand is what removes that gap, so the timing is pinned here.
      renderPhotos()

      expect(createImageProcessor).not.toHaveBeenCalled()
    })

    it('is built once and reused across batches', async () => {
      // Starting a worker costs more than the first photo takes to process.
      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg'])
      await screen.findByText('Added 1 of 1.')

      chooseFiles(['two.jpg'])
      await screen.findByText('Added 1 of 1.')

      expect(createImageProcessor).toHaveBeenCalledTimes(1)
    })

    it('is shut down when the screen goes away', async () => {
      const { unmount } = renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg'])
      await screen.findByText('Added 1 of 1.')

      unmount()

      expect(processorApi.dispose).toHaveBeenCalledOnce()
    })

    it('leaves nothing to shut down when no photo was ever chosen', () => {
      // The common case: opening an album to look at it. Nothing was started,
      // so there is nothing to tear down.
      const { unmount } = renderPhotos()
      unmount()

      expect(processorApi.dispose).not.toHaveBeenCalled()
    })
  })

  describe('choosing a cover', () => {
    it('makes the first photo the cover of an album that has none', async () => {
      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg'])

      await waitFor(() => expect(onCoverChosen).toHaveBeenCalledWith('photo-0'))
    })

    it('picks the first by position, not the first to finish uploading', async () => {
      // Uploads run four at a time and settle out of order, so the photo that
      // returns first is not necessarily the one at the front of the album.
      photosApi.storePhoto.mockImplementation(async ({ sortOrder }: { sortOrder: number }) => {
        await new Promise((resolve) => setTimeout(resolve, sortOrder === 0 ? 20 : 0))
        return photo(sortOrder)
      })

      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg', 'two.jpg'])

      await waitFor(() => expect(onCoverChosen).toHaveBeenCalledWith('photo-0'))
    })

    it('leaves an album that already has a cover alone', async () => {
      // A cover is a default for an empty album, not a rule that the newest
      // batch wins; otherwise every upload would overwrite a chosen cover.
      photosApi.listPhotos.mockResolvedValue([photo(0)])

      renderPhotos({ coverPhotoId: 'photo-0' })
      await screen.findByLabelText('Choose photos')

      chooseFiles(['two.jpg'])
      await screen.findByText('Added 1 of 1.')

      expect(onCoverChosen).not.toHaveBeenCalled()
    })

    it('keeps a cover she chose while the upload was still running', async () => {
      let land: () => void = () => {}
      photosApi.storePhoto.mockImplementation(async ({ sortOrder }: { sortOrder: number }) => {
        await new Promise<void>((resolve) => (land = resolve))
        return photo(sortOrder)
      })
      photosApi.listPhotos.mockResolvedValue([photo(5)])

      const view = renderPhotos()
      await screen.findByLabelText('Choose photos')
      chooseFiles(['two.jpg'])
      await waitFor(() => expect(photosApi.storePhoto).toHaveBeenCalled())

      // She makes photo 5 the cover mid-upload; the album comes back with it.
      view.rerender(
        <AlbumPhotos album={{ ...album, coverPhotoId: 'photo-5' }} onCoverChosen={onCoverChosen} />,
      )
      land()
      await screen.findByText('Added 1 of 1.')

      expect(onCoverChosen).not.toHaveBeenCalled()
    })

    it('asks for no cover when every upload failed', async () => {
      photosApi.storePhoto.mockRejectedValue(new Error('storage unavailable'))

      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg'])
      await screen.findByRole('alert', {}, { timeout: 5000 })

      expect(onCoverChosen).not.toHaveBeenCalled()
    })

    it('keeps the photos when the cover cannot be saved', async () => {
      // The upload succeeded. A failed cover is a cosmetic loss and must not
      // read as though the photographs had not arrived.
      onCoverChosen.mockRejectedValue(new Error('permission denied for column cover_photo_id'))

      renderPhotos()
      await screen.findByLabelText('Choose photos')

      chooseFiles(['one.jpg'])

      expect(await screen.findByText('Added 1 of 1.')).toBeInTheDocument()
      await waitFor(() => expect(onCoverChosen).toHaveBeenCalled())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })
})
