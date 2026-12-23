import { type FormEvent, useState } from 'react'
import type { Album, AlbumVisibility } from '../lib/albums'
import type { Identity } from '../lib/identity'
import { AlbumPhotos } from './AlbumPhotos'
import { AlbumStory } from './AlbumStory'
import { ShareAlbum } from './ShareAlbum'
import { AppHeader } from './AppHeader'
import { useConfirmation } from './useConfirmation'
import { useReturnFocus } from './useReturnFocus'

type AlbumPageProps = {
  identity: Identity
  onSignOut: () => Promise<void>
  album: Album
  /** A photo to open on arrival, from a search result. */
  openPhotoId?: string | null
  onBack: () => void
  onRename: (title: string) => Promise<void>
  onChangeDescription: (description: string) => Promise<void>
  onChangeStory: (story: string, draftId: string | null) => Promise<void>
  onDelete: () => Promise<void>
  onCoverChosen: (photoId: string) => Promise<void>
  onChangeVisibility: (visibility: AlbumVisibility) => Promise<void>
}

export function AlbumPage({
  identity,
  onSignOut,
  album,
  openPhotoId = null,
  onBack,
  onRename,
  onChangeDescription,
  onChangeStory,
  onDelete,
  onCoverChosen,
  onChangeVisibility,
}: AlbumPageProps) {
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(album.title)
  const [describing, setDescribing] = useState(false)
  const [description, setDescription] = useState(album.description ?? '')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const confirmation = useConfirmation()
  const renameOpener = useReturnFocus(renaming)
  const describeOpener = useReturnFocus(describing)
  const deleteOpener = useReturnFocus(confirmingDelete)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<void>, fallback: string) {
    setPending(true)
    setError(null)

    try {
      await action()
      return true
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : fallback)
      return false
    } finally {
      setPending(false)
    }
  }

  function startRenaming() {
    setTitle(album.title)
    setError(null)
    setRenaming(true)
  }

  function startDescribing() {
    setDescription(album.description ?? '')
    setError(null)
    setDescribing(true)
  }

  async function handleDescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const saved = await run(
      () => onChangeDescription(description),
      'Could not save the description.',
    )
    if (saved) setDescribing(false)
  }

  async function handleRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!title.trim()) {
      setError('Give the album a title.')
      return
    }

    const renamed = await run(() => onRename(title), 'Could not rename the album.')
    if (renamed) setRenaming(false)
  }

  return (
    <div className="app-shell">
      <AppHeader identity={identity} onSignOut={onSignOut} />

      <main className="album-main">
        <button className="back-link" type="button" onClick={onBack}>
          <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">
            <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          All albums
        </button>

        <div className="album-heading">
          {renaming ? (
            <>
              {/* The visible title becomes the field being edited; the page keeps
                  its main heading for anyone moving through it by headings. */}
              <h1 className="visually-hidden">{album.title}</h1>
              <form className="rename-form" onSubmit={handleRename}>
                <label htmlFor="rename-title">
                  <span>Album title</span>
                  <input
                    id="rename-title"
                    name="rename-title"
                    type="text"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={120}
                    autoFocus
                    required
                  />
                </label>
                <div className="rename-actions">
                  <button className="primary-button" type="submit" disabled={pending}>
                    {pending ? 'Saving…' : 'Save title'}
                  </button>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => setRenaming(false)}
                    disabled={pending}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="album-title-row">
              <h1>{album.title}</h1>
              <button
                className="chip-button"
                type="button"
                onClick={startRenaming}
                ref={renameOpener()}
              >
                Rename album
              </button>
            </div>
          )}
        </div>

        {/* Part of the heading, not a control block of its own. A description
            is what the album is about, so it belongs under the title with the
            spacing of a subtitle rather than a section's worth of air. */}
        <section className="album-summary" aria-labelledby="description-title">
          <h2 className="visually-hidden" id="description-title">Description</h2>
          {describing ? (
            <form className="rename-form" onSubmit={handleDescription}>
              <label htmlFor="album-description">
                <span>What is this album about?</span>
                <textarea
                  id="album-description"
                  name="album-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={2000}
                  rows={4}
                  autoFocus
                />
              </label>
              <div className="rename-actions">
                <button className="primary-button" type="submit" disabled={pending}>
                  {pending ? 'Saving…' : 'Save description'}
                </button>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setDescribing(false)}
                  disabled={pending}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <p className="album-description">
              <span>{album.description || 'No description yet.'}</span>{' '}
              <button
                className="chip-button"
                type="button"
                onClick={startDescribing}
                ref={describeOpener()}
              >
                {album.description ? 'Edit description' : 'Add a description'}
              </button>
            </p>
          )}
        </section>

        {error && <p className="form-message error" role="alert">{error}</p>}

        {/* Keyed by album: what it holds about uploads and loading belongs to one album. */}
        <AlbumPhotos key={album.id} album={album} openPhotoId={openPhotoId} onCoverChosen={onCoverChosen} />

        {/* After the photographs, for the same reason as sharing: a story is
            written once they are in, and above them it pushed the first one
            below the middle of a phone screen. Visitors still read it first. */}
        <AlbumStory album={album} onChangeStory={onChangeStory} />

        {/* After the album, not before it. Sharing is what you do once the
            photographs are in, and above them it stood between the owner and
            the thing they came to work on. */}
        <ShareAlbum
          albumId={album.id}
          visibility={album.visibility}
          onChangeVisibility={onChangeVisibility}
        />

        <section className="danger-zone" aria-labelledby="danger-title">
          <h2 id="danger-title">Delete album</h2>
          {confirmingDelete ? (
            <>
              <p {...confirmation.warning}>
                Deleting <strong>{album.title}</strong> cannot be undone.
              </p>
              <div className="danger-actions">
                <button
                  className="danger-button"
                  type="button"
                  disabled={pending}
                  onClick={() => run(onDelete, 'Could not delete the album.')}
                >
                  {pending ? 'Deleting…' : 'Yes, delete this album'}
                </button>
                <button
                  className="text-button"
                  type="button"
                  disabled={pending}
                  onClick={() => setConfirmingDelete(false)}
                  {...confirmation.keep}
                >
                  Keep it
                </button>
              </div>
            </>
          ) : (
            <>
              <p>Removes the album shell. Photos it holds go with it.</p>
              <button
                className="secondary-button"
                type="button"
                onClick={() => setConfirmingDelete(true)}
                ref={deleteOpener()}
              >
                Delete album
              </button>
            </>
          )}
        </section>
      </main>
    </div>
  )
}
