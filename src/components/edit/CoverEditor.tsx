import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { coverArt, isPNG, type CoverArt } from '@/edit/tags'
import { t } from '@/i18n'

/** JPEG or PNG under about 1.5 MB as it is; anything else made a JPEG of at most 1200 pixels. */
export async function prepareCover(file: Blob): Promise<CoverArt | null> {
  const data = new Uint8Array(await file.arrayBuffer())
  const art = coverArt(data)
  const isJPEG = data[0] === 0xff && data[1] === 0xd8
  if ((isJPEG || isPNG(art)) && data.length <= 1_500_000) return art
  try {
    const image = await createImageBitmap(file)
    const scale = Math.min(1, 1200 / Math.max(1, image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    image.close()
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    return jpeg ? coverArt(new Uint8Array(await jpeg.arrayBuffer()), 'image/jpeg') : null
  } catch {
    return null
  }
}

/** The cover inside the file: a picture to use instead, or none. */
export function CoverEditor({
  cover,
  onChange,
  placeholder,
}: {
  cover: CoverArt | null
  onChange: (cover: CoverArt | null) => void
  placeholder: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const url = useMemo(() => (cover ? URL.createObjectURL(new Blob([cover.data as BlobPart], { type: cover.mimeType })) : null), [cover])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])

  const use = async (file: File | undefined) => {
    if (!file) return
    const prepared = await prepareCover(file)
    if (!prepared) {
      setProblem(t("That picture couldn't be read."))
      return
    }
    setProblem(null)
    onChange(prepared)
  }

  return (
    <div className="cover-editor">
      <div className="cover-editor__art">{url ? <img src={url} alt="" /> : <ImagePlus size={26} />}</div>
      <div className="cover-editor__actions">
        <button className="pill" onClick={() => input.current?.click()}>
          <ImagePlus size={14} />
          {t('Choose a picture')}
        </button>
        {cover ? (
          <button className="pill" style={{ color: 'var(--danger)' }} onClick={() => onChange(null)}>
            <Trash2 size={14} />
            {t('Remove')}
          </button>
        ) : (
          <span className="row__hint">{placeholder}</span>
        )}
        {problem ? <span className="row__hint" style={{ color: 'var(--danger)' }}>{problem}</span> : null}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          void use(event.target.files?.[0])
          event.target.value = ''
        }}
      />
    </div>
  )
}
