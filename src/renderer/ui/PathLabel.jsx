import './PathLabel.css'

// A path cut at its start where it doesn't fit (…roles\owner\role.md), so its file's name and the folders nearest it stay
export default function PathLabel({ path }) {
  return <span className="path-label" dir="rtl"><bdi>{path}</bdi></span>
}
