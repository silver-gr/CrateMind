import { MetallicPaint } from 'cratemind-frontend'

// A simple stand-in mark (a record in a crate), drawn black on transparent: the shader reads the shape from its
// alpha. The app's own mark is /logo-mark.svg; an inline data URL keeps the card offline.
const MARK = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 100 100">' +
  '<circle cx="50" cy="42" r="30" fill="none" stroke="#000" stroke-width="9"/>' +
  '<circle cx="50" cy="42" r="7" fill="#000"/>' +
  '<rect x="12" y="62" width="76" height="26" rx="5" fill="#000"/></svg>',
)

/**
 * The About window's brand mark (`BrandMark`): Metallic Paint over the logo, with the app's «prism» settings. In the app
 * it is blended (`mix-blend-screen`) over the full-colour logo; here alone, with the reveal (`intro`) off so the
 * still frame shows the settled metal.
 */
export const BrandMark = () => {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div style={{ width: 160, height: 160 }}>
        <MetallicPaint imageSrc={MARK} color="#9cc4ff" dispersion={1} density={6} softness={0.8} distortion={0.4}
          edgeBend={0.4} angle={0} scale={0.92} intro={false} />
      </div>
    </div>
  )
}

/**
 * The «CrateMind» wordmark under the mark (`BrandWordmark`): text mode in Geist 800, white, the «liquid» settings.
 * In the app the metal flows; `paused` here holds one frame so the still capture is steady.
 */
export const Wordmark = () => {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div style={{ width: 200, height: 56 }}>
        <MetallicPaint text="CrateMind" fontFamily="'Geist Variable', system-ui, sans-serif" fontWeight={800}
          color="#ffffff" density={0.8} softness={0.18} dispersion={0.2} distortion={0.48} edgeBend={0.32} angle={102}
          speed={0.95} scale={1.03} intro={false} paused />
      </div>
    </div>
  )
}
