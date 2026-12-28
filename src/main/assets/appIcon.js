import standard from './icon.png?asset'
import macos from './icon-macos.png?asset'

export const icon = process.platform === 'darwin' ? macos : standard // @macOS the Dock puts an icon without its own background on a grey plate
