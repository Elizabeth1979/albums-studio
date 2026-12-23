/**
 * Hands the person a file to keep, under the given name.
 *
 * The object URL is released a minute later, after the browser has taken the
 * file: released at once, Safari and Firefox can cancel the download.
 */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
