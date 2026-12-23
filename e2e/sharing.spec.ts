import { type Page, expect, test } from '@aee/cli/test'
import { sampleFile } from './support/sample-image'
import { albumRecord, stubSupabase } from './support/supabase-stub'

async function openAlbum(page: Page, options = {}) {
  const calls = await stubSupabase(page, { albums: [albumRecord()], ...options })

  await page.goto('/')
  await page.getByLabel('Email', { exact: true }).fill('person@example.com')
  await page.getByLabel('Password', { exact: true }).fill('the-right-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: /Summer by the lake/ }).click()

  return calls
}

test.describe('sharing an album', () => {
  test('starts private, with no link anywhere on the page', async ({ page }) => {
    await openAlbum(page)

    await expect(page.getByRole('radio', { name: /Only me/ })).toBeChecked()
    await expect(page.getByLabel('The link', { exact: true })).toBeHidden()
  })

  test('produces a link once sharing is turned on and confirmed', async ({ page }) => {
    const calls = await openAlbum(page)

    // Clicked rather than `.check()`: the control is fully controlled by the
    // album's stored visibility, so it only moves once the save comes back.
    await page.getByRole('radio', { name: /Anyone with the link/ }).click()
    // Choosing is not sharing: nothing is written until she says yes.
    await expect(page.getByRole('button', { name: 'Keep it private' })).toBeFocused()
    expect(calls.albums()[0].visibility).toBe('private')
    await page.getByRole('button', { name: 'Share it' }).click()

    await expect(page.getByLabel('The link', { exact: true })).toHaveValue(
      /\/shared\/token-for-the-album$/,
    )
    expect(calls.albums()[0].visibility).toBe('link')
  })

  test('turning sharing off is recorded immediately', async ({ page }) => {
    const calls = await openAlbum(page, { albums: [albumRecord({ visibility: 'link' })] })

    await page.getByRole('radio', { name: /Only me/ }).click()

    await expect(page.getByLabel('The link', { exact: true })).toBeHidden()
    expect(calls.albums()[0].visibility).toBe('private')
  })

  test('replaces the link only after confirming', async ({ page }) => {
    await openAlbum(page, { albums: [albumRecord({ visibility: 'link' })] })
    await expect(page.getByLabel('The link', { exact: true })).toHaveValue(/token-for-the-album$/)

    await page.getByRole('button', { name: 'Replace this link' }).click()
    await expect(page.getByLabel('The link', { exact: true })).toHaveValue(/token-for-the-album$/)

    await page.getByRole('button', { name: 'Replace the link' }).click()
    await expect(page.getByLabel('The link', { exact: true })).toHaveValue(/token-after-1-rotations$/)
  })
})

test.describe('opening a shared album as a visitor', () => {
  const SHARED = {
    'good-token': {
      album: {
        title: 'Summer by the lake',
        description: 'A week by the water',
        layout: 'masonry' as const,
      },
      photos: [
        {
          id: 'photo-1',
          caption: 'Dinner on the last night',
          alt: 'A long table set for twelve',
          sortOrder: 0,
          thumbnailUrl: '/shared-pixel.png',
          fullUrl: '/shared-full.png',
          stories: ['We had been walking since six.'],
        },
      ],
    },
  }

  const TWO_PHOTOS = {
    'good-token': {
      album: SHARED['good-token'].album,
      photos: [
        SHARED['good-token'].photos[0],
        {
          id: 'photo-2',
          caption: null,
          alt: 'The lake at dawn',
          sortOrder: 1,
          thumbnailUrl: '/shared-pixel.png',
          fullUrl: '/shared-full.png',
          stories: [],
        },
      ],
    },
  }

  test('offers the full-quality original where there is one, and saves it as a file', async ({ page }) => {
    const WITH_ORIGINAL = {
      'good-token': {
        album: SHARED['good-token'].album,
        photos: [
          { ...TWO_PHOTOS['good-token'].photos[0], hasOriginal: true },
          { ...TWO_PHOTOS['good-token'].photos[1], hasOriginal: false },
        ],
      },
    }
    await stubSupabase(page, { shared: WITH_ORIGINAL })
    await page.goto('/shared/good-token')

    const offers = page.getByRole('button', { name: /Download full quality/ })
    // Only the photograph that has an original offers one.
    await expect(offers).toHaveCount(1)
    await expect(offers).toHaveAccessibleName('Download full quality of photograph 1')

    const download = page.waitForEvent('download')
    await offers.click()
    expect((await download).suggestedFilename()).toBe('photo-photo-1.jpg')
  })

    test('needs no account at all', async ({ page }) => {
    // The whole point. A visitor arriving cold must never meet a sign-in form.
    await stubSupabase(page, { shared: SHARED })

    await page.goto('/shared/good-token')

    await expect(page.getByRole('heading', { name: 'Summer by the lake' })).toBeVisible()
    await expect(page.getByLabel('Email', { exact: true })).toBeHidden()
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeHidden()
  })

  test('shows the published caption, story and alt text', async ({ page }) => {
    await stubSupabase(page, { shared: SHARED })

    await page.goto('/shared/good-token')

    await expect(page.getByText('Dinner on the last night')).toBeVisible()
    await expect(page.getByText('We had been walking since six.')).toBeVisible()
    await expect(page.getByRole('img', { name: 'A long table set for twelve' })).toBeVisible()
  })

  test('offers a visitor nothing to change', async ({ page }) => {
    // Opening a photograph is a button, so the test is about editing rather
    // than about buttons: nothing here writes anything.
    await stubSupabase(page, { shared: SHARED })

    await page.goto('/shared/good-token')
    await expect(page.getByRole('heading', { name: 'Summer by the lake' })).toBeVisible()

    expect(await page.getByRole('textbox').count()).toBe(0)
    for (const name of ['Edit', 'Delete', 'Save', 'Rename', 'Choose photos', 'Sign out']) {
      await expect(page.getByRole('button', { name: new RegExp(name) })).toHaveCount(0)
    }
  })

  test('opens a photograph to fill the screen', async ({ page }) => {
    await stubSupabase(page, { shared: TWO_PHOTOS })

    await page.goto('/shared/good-token')
    await page.getByRole('button', { name: 'A long table set for twelve' }).click()

    const lightbox = page.getByRole('dialog')
    await expect(lightbox).toBeVisible()
    await expect(lightbox.getByRole('img')).toHaveAttribute('src', '/shared-full.png')
    await expect(lightbox).toContainText('1 of 2')
  })

  test('shows what the owner wrote beside the open photograph', async ({ page }) => {
    await stubSupabase(page, { shared: TWO_PHOTOS })

    await page.goto('/shared/good-token')
    await page.getByRole('button', { name: 'A long table set for twelve' }).click()

    const lightbox = page.getByRole('dialog')
    await expect(lightbox).toContainText('Dinner on the last night')
    await expect(lightbox).toContainText('We had been walking since six.')
  })

  test('steps between photographs, and wraps at the end', async ({ page }) => {
    await stubSupabase(page, { shared: TWO_PHOTOS })

    await page.goto('/shared/good-token')
    await page.getByRole('button', { name: 'A long table set for twelve' }).click()

    const lightbox = page.getByRole('dialog')
    await lightbox.getByRole('button', { name: /Next/ }).click()
    await expect(lightbox).toContainText('2 of 2')

    // Wrapping matters most on a phone, where the arrows are small and a dead
    // one at the end is a trap.
    await lightbox.getByRole('button', { name: /Next/ }).click()
    await expect(lightbox).toContainText('1 of 2')

    await lightbox.getByRole('button', { name: /Previous/ }).click()
    await expect(lightbox).toContainText('2 of 2')
  })

  test('steps with the arrow keys too', async ({ page }) => {
    await stubSupabase(page, { shared: TWO_PHOTOS })

    await page.goto('/shared/good-token')
    await page.getByRole('button', { name: 'A long table set for twelve' }).click()

    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('dialog')).toContainText('2 of 2')

    await page.keyboard.press('ArrowLeft')
    await expect(page.getByRole('dialog')).toContainText('1 of 2')
  })

  test('closes on Escape and gives focus back to the photograph', async ({ page }) => {
    await stubSupabase(page, { shared: TWO_PHOTOS })

    await page.goto('/shared/good-token')
    const opener = page.getByRole('button', { name: 'A long table set for twelve' })
    await opener.click()
    await expect(page.getByRole('dialog')).toBeVisible()

    await page.keyboard.press('Escape')

    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(opener).toBeFocused()
  })

  test('closes on the close button', async ({ page }) => {
    await stubSupabase(page, { shared: TWO_PHOTOS })

    await page.goto('/shared/good-token')
    await page.getByRole('button', { name: 'A long table set for twelve' }).click()
    await page.getByRole('button', { name: 'Close' }).click()

    await expect(page.getByRole('dialog')).toBeHidden()
  })

  test('shows the full photograph, not the thumbnail stretched', async ({ page }) => {
    // A thumbnail is 400px on its longest edge. A phone filling its width with
    // one upscales it about three times, which is what a visitor reported: the
    // album loaded, and every photograph in it was soft.
    await stubSupabase(page, { shared: SHARED })

    await page.goto('/shared/good-token')

    const image = page.getByRole('img', { name: 'A long table set for twelve' })
    await expect(image).toHaveAttribute('src', '/shared-full.png')
    await expect(image).toHaveAttribute('srcset', /shared-full\.png 2000w/)
    await expect(image).toHaveAttribute('srcset', /shared-pixel\.png 400w/)
  })

  test('still shows a photograph when only the thumbnail could be signed', async ({ page }) => {
    await stubSupabase(page, {
      shared: {
        'good-token': {
          ...SHARED['good-token'],
          photos: [{ ...SHARED['good-token'].photos[0], fullUrl: null }],
        },
      },
    })

    await page.goto('/shared/good-token')

    const image = page.getByRole('img', { name: 'A long table set for twelve' })
    await expect(image).toHaveAttribute('src', '/shared-pixel.png')
  })

  test('says the same thing for a wrong link as a withdrawn one', async ({ page }) => {
    // Distinguishing them would turn a share link into a way to probe for
    // albums that exist.
    await stubSupabase(page, { shared: SHARED })

    await page.goto('/shared/never-existed')

    await expect(
      page.getByRole('heading', { name: 'This album is not available.' }),
    ).toBeVisible()
  })
})
