import { TriangleAlert } from 'lucide-react'
import './Notice.css'

// An amber callout: an icon beside an optional bold title, the text, and an optional action below
export default function Notice({ icon: Icon = TriangleAlert, title, action, className = '', children }) {
  return (
    <div className={`notice ${className}`}>
      <Icon size={18} className="notice-icon" />
      <div>
        {title && <b className="notice-title">{title}</b>}
        <div className="notice-text">{children}</div>
        {action && <div className="notice-action">{action}</div>}
      </div>
    </div>
  )
}
