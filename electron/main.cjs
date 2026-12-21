const { app, BrowserWindow, ipcMain, nativeTheme, shell, session, screen } = require('electron')
const path = require('path')
const fs = require('fs')
const { spawn } = require('child_process')
const axios = require('axios')

// Configuration
nativeTheme.themeSource = 'dark'
let mainWindow = null
let autoUpdater = null

// Paths
const userDataPath = app.getPath('userData')
const installedAppsPath = path.join(userDataPath, 'installed-apps.json')

const appNameMapping = {
  'listx': 'listx',
  'todox': 'todox',
  'to-dox': 'todox',
  'smart-todo': 'todox',  // To-DoX s'installe comme "Smart-ToDo"
  'autonum': 'autonum',
  'rendexpress': 'rendexpress',
  'tontonkad': 'tontonkad',
  'caneflow': 'caneflow',
  'rackula': 'rackula',
  'nexus': 'nexus',
}

// ============================================
// WINDOW CREATION
// ============================================

function createWindow() {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const width = Math.min(1700, workArea.width)
  const height = Math.min(1100, workArea.height)
  mainWindow = new BrowserWindow({
    width,
    height,
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    minWidth: Math.min(900, width),
    minHeight: Math.min(600, height),
    title: 'CEA AppStore',
    frame: false, // Custom title bar
    backgroundColor: '#0a0a0a',
    icon: path.join(__dirname, '../build/icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })

  // Load app
  if (app.isPackaged) {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  } else {
    mainWindow.loadURL('http://localhost:5590')
    mainWindow.webContents.openDevTools()
  }

  // Window controls
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function initializeAutoUpdater() {
  if (!app.isPackaged || autoUpdater) {
    return
  }

  ;({ autoUpdater } = require('electron-updater'))

  autoUpdater.autoDownload = false
  // CEA: experimental releases are installed manually through Appstore.
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  if (/^\d+\.\d+\.\d+-/.test(app.getVersion())) {
    autoUpdater.checkForUpdates = async () => null;
    autoUpdater.checkForUpdatesAndNotify = async () => null;
  }
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('update-available', (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-available', {
        version: info.version,
        releaseDate: info.releaseDate,
        releaseNotes: info.releaseNotes,
      })
    }
  })

  autoUpdater.on('download-progress', (progressObj) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('download-progress', {
        percent: progressObj.percent,
        transferred: progressObj.transferred,
        total: progressObj.total,
        bytesPerSecond: progressObj.bytesPerSecond,
      })
    }
  })

  autoUpdater.on('update-downloaded', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-downloaded')
    }
  })

  autoUpdater.on('error', (error) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-error', error.message)
    }
  })
}

// ============================================
// ELECTRON APP LIFECYCLE
// ============================================

app.whenReady().then(() => {
  if (app.isPackaged) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; " +
            "style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: https:; " +
            "connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://github.com; " +
            "font-src 'self' data:"
          ]
        }
      })
    })
  }

  initializeAutoUpdater()
  createWindow()

  // Check for updates after 3 seconds (production only)
  setTimeout(() => {
    if (autoUpdater) {
      autoUpdater.checkForUpdates()
    }
  }, 3000)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// ============================================
// IPC HANDLERS - APP STORE UPDATES
// ============================================

ipcMain.handle('check-for-updates', async () => {
  if (app.isPackaged) {
    return await autoUpdater.checkForUpdates()
  }
  return null
})

ipcMain.on('download-update', () => {
  if (!autoUpdater) {
    console.error('AutoUpdater not initialized')
    return
  }
  console.log('Starting update download...')
  autoUpdater.downloadUpdate()
})

ipcMain.on('install-update', () => {
  if (!autoUpdater) {
    console.error('AutoUpdater not initialized')
    return
  }
  console.log('Quitting and installing update...')
  autoUpdater.quitAndInstall()
})

// ============================================
// IPC HANDLERS - WINDOW CONTROLS
// ============================================

ipcMain.handle('window-minimize', () => {
  mainWindow.minimize()
})

ipcMain.handle('window-maximize', () => {
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize()
  } else {
    mainWindow.maximize()
  }
  return mainWindow.isMaximized()
})

ipcMain.handle('window-close', () => {
  mainWindow.close()
})

// ============================================
// IPC HANDLERS - INSTALLED APPS TRACKING
// ============================================

/**
 * Check if an app is really installed on Windows by checking the registry
 * @param {string} appName - Name of the app to check
 * @returns {Promise<{installed: boolean, version?: string, displayName?: string}>}
 */
async function checkWindowsInstallation(appName) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ installed: false })
      return
    }

    // Search in Windows Registry for installed apps
    const registryPaths = [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    ]

    let foundApp = null

    // Check each registry path
    const checkPath = (pathIndex) => {
      if (pathIndex >= registryPaths.length) {
        resolve(foundApp || { installed: false })
        return
      }

      const regPath = registryPaths[pathIndex]

      // Use reg query to search the registry
      const regQuery = spawn('reg', ['query', regPath, '/s', '/f', appName, '/d'], {
        windowsHide: true,
      })

      let output = ''

      regQuery.stdout.on('data', (data) => {
        output += data.toString()
      })

      regQuery.on('close', (code) => {
        // Parse the output to find DisplayName and DisplayVersion
        const lines = output.split('\n')
        let currentKey = null
        let displayName = null
        let displayVersion = null
        let installLocation = null
        let displayIcon = null

        for (const line of lines) {
          // Detect registry key
          if (line.includes('HKEY_')) {
            currentKey = line.trim()
            displayName = null
            displayVersion = null
          }

          // Extract DisplayName
          if (line.includes('DisplayName') && line.includes('REG_SZ')) {
            const match = line.match(/DisplayName\s+REG_SZ\s+(.+)/)
            if (match) {
              displayName = match[1].trim()
            }
          }

          // Extract DisplayVersion
          if (line.includes('DisplayVersion') && line.includes('REG_SZ')) {
            const match = line.match(/DisplayVersion\s+REG_SZ\s+(.+)/)
            if (match) {
              displayVersion = match[1].trim()
            }
          }

          if (line.includes('InstallLocation') && line.includes('REG_SZ')) {
            const match = line.match(/InstallLocation\s+REG_SZ\s+(.+)/)
            if (match) {
              installLocation = match[1].trim()
            }
          }

          if (line.includes('DisplayIcon') && line.includes('REG_SZ')) {
            const match = line.match(/DisplayIcon\s+REG_SZ\s+(.+)/)
            if (match) {
              displayIcon = match[1].trim()
            }
          }

          // If we found a matching app
          if (displayName && displayName.toLowerCase().includes(appName.toLowerCase())) {
            foundApp = {
              installed: true,
              version: displayVersion,
              displayName: displayName,
              installLocation: installLocation,
              displayIcon: displayIcon,
            }
            // Continue searching to get the most recent version if multiple entries
          }
        }

        // Check next path
        checkPath(pathIndex + 1)
      })

      regQuery.on('error', () => {
        // Error, try next path
        checkPath(pathIndex + 1)
      })
    }

    checkPath(0)
  })
}

function checkAppDataInstallation(appId) {
  if (process.platform !== 'win32') {
    return { installed: false }
  }

  const appDataRoot = app.getPath('appData')
  const appDataMap = {
    todox: path.join(appDataRoot, 'To-DoX'),
  }

  const installPath = appDataMap[appId]
  if (!installPath) {
    return { installed: false }
  }

  if (fs.existsSync(installPath)) {
    return {
      installed: true,
      displayName: 'To-DoX',
      version: null,
      installPath,
    }
  }

  return { installed: false }
}

function normalizeRegistryPath(value) {
  if (!value) return null
  let cleaned = value.trim().replace(/^"+|"+$/g, '')
  const commaIndex = cleaned.indexOf(',')
  if (commaIndex !== -1) {
    cleaned = cleaned.slice(0, commaIndex)
  }
  return cleaned
}

function expandEnvPath(pathStr) {
  const appData = process.env.APPDATA || app.getPath('appData')
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  return pathStr
    .replace(/%APPDATA%/gi, appData)
    .replace(/%LOCALAPPDATA%/gi, localAppData)
    .replace(/%PROGRAMFILES%/gi, process.env.PROGRAMFILES || 'C:\\Program Files')
    .replace(/%PROGRAMFILES\(X86\)%/gi, process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)')
    .replace(/%USERPROFILE%/gi, app.getPath('home'))
    .replace(/%TEMP%/gi, app.getPath('temp'))
}

function findExecutableInDirectory(directory, appName, appId) {
  if (!directory || !fs.existsSync(directory)) return null

  const entries = fs.readdirSync(directory, { withFileTypes: true })
  const exeFiles = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
    .map((entry) => entry.name)

  if (!exeFiles.length) return null

  const lowerName = (appName || '').toLowerCase().replace(/\s+/g, '')
  const lowerId = (appId || '').toLowerCase()
  const preferred = exeFiles.find((name) => {
    const normalized = name.toLowerCase()
    return normalized.includes(lowerName) || normalized.includes(lowerId)
  })

  const withoutUninstall = exeFiles.find((name) => {
    const normalized = name.toLowerCase()
    return !normalized.includes('uninstall') && !normalized.includes('unins')
  })

  const selected = preferred || withoutUninstall || exeFiles[0]
  return path.join(directory, selected)
}

function getSearchNamesForApp(appId, appName) {
  const names = new Set([appId, appName].filter(Boolean))
  for (const [searchName, canonicalId] of Object.entries(appNameMapping)) {
    if (canonicalId === appId) {
      names.add(searchName)
    }
  }
  return Array.from(names)
}

async function resolveLaunchPath(appId, appName) {
  if (process.platform !== 'win32') return null

  const searchNames = getSearchNamesForApp(appId, appName)
  for (const name of searchNames) {
    const registryCheck = await checkWindowsInstallation(name)
    if (!registryCheck.installed) continue

    const displayIcon = normalizeRegistryPath(registryCheck.displayIcon)
    if (displayIcon && displayIcon.toLowerCase().endsWith('.exe') && fs.existsSync(displayIcon)) {
      return displayIcon
    }

    const installLocation = normalizeRegistryPath(registryCheck.installLocation)
    const exeFromInstall = findExecutableInDirectory(installLocation, appName, appId)
    if (exeFromInstall) return exeFromInstall
  }

  const appDataCheck = checkAppDataInstallation(appId)
  if (appDataCheck.installed) {
    const exeFromAppData = findExecutableInDirectory(appDataCheck.installPath, appName, appId)
    if (exeFromAppData) return exeFromAppData
  }

  return null
}

function resolveLaunchPathFromDetectionConfig(detectionConfig, appName, appId) {
  if (!detectionConfig) return null

  const { priority, files, directories } = detectionConfig

  const checkFiles = () => {
    if (!files || files.length === 0) return null
    for (const fileObj of files) {
      if (!fileObj?.path) continue
      const expandedPath = expandEnvPath(fileObj.path)
      if (!fs.existsSync(expandedPath)) continue
      try {
        const stats = fs.statSync(expandedPath)
        if (stats.isDirectory()) {
          const exePath = findExecutableInDirectory(expandedPath, appName, appId)
          if (exePath) return exePath
        } else {
          return expandedPath
        }
      } catch {
        continue
      }
    }
    return null
  }

  const checkDirectories = () => {
    if (!directories || directories.length === 0) return null
    for (const dirObj of directories) {
      if (!dirObj?.path) continue
      const expandedPath = expandEnvPath(dirObj.path)
      if (!fs.existsSync(expandedPath)) continue
      try {
        const stats = fs.statSync(expandedPath)
        if (stats.isDirectory()) {
          const exePath = findExecutableInDirectory(expandedPath, appName, appId)
          if (exePath) return exePath
        } else {
          return expandedPath
        }
      } catch {
        continue
      }
    }
    return null
  }

  if (priority === 'files') {
    return checkFiles() || checkDirectories()
  }

  if (priority === 'directories') {
    return checkDirectories() || checkFiles()
  }

  return checkFiles() || checkDirectories()
}

ipcMain.handle('get-installed-apps', async () => {
  try {
    let installedApps = { apps: {} }

    // Read our tracking file
    if (fs.existsSync(installedAppsPath)) {
      const data = fs.readFileSync(installedAppsPath, 'utf-8')
      installedApps = JSON.parse(data)
    }

    const verifiedApps = {}

    // 1. Verify tracked apps are still installed
    for (const [appId, appInfo] of Object.entries(installedApps.apps)) {
      const windowsCheck = await checkWindowsInstallation(appId)
      const fileCheck = windowsCheck.installed ? null : checkAppDataInstallation(appId)
      const installCheck = windowsCheck.installed ? windowsCheck : fileCheck

      if (installCheck && installCheck.installed) {
        // Try to extract version from DisplayName if DisplayVersion is missing
        let detectedVersion = installCheck.version
        if (!detectedVersion && installCheck.displayName) {
          // Extract version from "AppName 1.2.3" format
          const versionMatch = installCheck.displayName.match(/(\d+\.\d+\.\d+)/)
          detectedVersion = versionMatch ? versionMatch[1] : null
        }
        detectedVersion = detectedVersion || appInfo.version || 'unknown'

        console.log(`[${appId}] Detected version: ${detectedVersion} (from ${installCheck.version ? 'registry DisplayVersion' : detectedVersion !== 'unknown' ? 'DisplayName' : 'cache'})`)
        verifiedApps[appId] = {
          ...appInfo,
          version: detectedVersion,
          displayName: installCheck.displayName || appInfo.displayName,
          lastChecked: new Date().toISOString(),
        }
      } else {
        console.log(`App ${appId} was tracked but not found in Windows registry - removing`)
      }
    }

    // 2. Check for apps installed manually (not via AppStore)
    for (const [searchName, canonicalId] of Object.entries(appNameMapping)) {
      // Skip if we already have the canonical ID tracked
      if (verifiedApps[canonicalId]) continue

      const windowsCheck = await checkWindowsInstallation(searchName)
      const fileCheck = windowsCheck.installed ? null : checkAppDataInstallation(canonicalId)
      const installCheck = windowsCheck.installed ? windowsCheck : fileCheck

      if (installCheck && installCheck.installed) {
        // Try to extract version from DisplayName if DisplayVersion is missing
        let detectedVersion = installCheck.version
        if (!detectedVersion && installCheck.displayName) {
          // Extract version from "AppName 1.2.3" format
          const versionMatch = installCheck.displayName.match(/(\d+\.\d+\.\d+)/)
          detectedVersion = versionMatch ? versionMatch[1] : null
        }
        detectedVersion = detectedVersion || 'unknown'

        console.log(`Found ${searchName} (${canonicalId}) installed manually (not via AppStore) - adding to tracked apps`)
        verifiedApps[canonicalId] = {
          version: detectedVersion,
          displayName: installCheck.displayName,
          installedAt: new Date().toISOString(),
          lastChecked: new Date().toISOString(),
          manualInstall: true,
        }
        // Stop searching other aliases for this app
        break
      }
    }

    // Update the file with verified apps
    installedApps.apps = verifiedApps
    fs.writeFileSync(installedAppsPath, JSON.stringify(installedApps, null, 2))

    return { apps: verifiedApps }
  } catch (error) {
    console.error('Error reading installed apps:', error)
    return { apps: {} }
  }
})

ipcMain.handle('save-installed-app', (event, appData) => {
  try {
    let installedApps = { apps: {} }

    if (fs.existsSync(installedAppsPath)) {
      const data = fs.readFileSync(installedAppsPath, 'utf-8')
      installedApps = JSON.parse(data)
    }

    installedApps.apps[appData.id] = {
      version: appData.version,
      installedAt: new Date().toISOString(),
      lastChecked: new Date().toISOString(),
    }

    fs.writeFileSync(installedAppsPath, JSON.stringify(installedApps, null, 2))
    return { success: true }
  } catch (error) {
    console.error('Error saving installed app:', error)
    return { success: false, error: error.message }
  }
})

ipcMain.handle('remove-installed-app', (event, appId) => {
  try {
    if (fs.existsSync(installedAppsPath)) {
      const data = fs.readFileSync(installedAppsPath, 'utf-8')
      const installedApps = JSON.parse(data)

      delete installedApps.apps[appId]

      fs.writeFileSync(installedAppsPath, JSON.stringify(installedApps, null, 2))
      return { success: true }
    }
    return { success: false, error: 'File not found' }
  } catch (error) {
    console.error('Error removing installed app:', error)
    return { success: false, error: error.message }
  }
})

// ============================================
// IPC HANDLERS - APP DOWNLOAD & INSTALL
// ============================================

ipcMain.handle('download-app', async (event, downloadUrl, appName) => {
  try {
    const tempDir = app.getPath('temp')
    const fileName = `${appName}-installer.exe`
    const filePath = path.join(tempDir, fileName)

    // Configuration optimisée pour améliorer les performances
    const response = await axios({
      url: downloadUrl,
      method: 'GET',
      responseType: 'stream',
      timeout: 300000, // 5 minutes timeout
      maxRedirects: 5,
      headers: {
        'Accept-Encoding': 'gzip, deflate, br',
        'User-Agent': 'CEA-AppStore/1.0.0',
      },
      // Optimisation de la connection
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    })

    const totalSize = parseInt(response.headers['content-length'], 10)
    let downloadedSize = 0
    let lastProgressUpdate = Date.now()
    let lastDownloadedSize = 0

    const writer = fs.createWriteStream(filePath)

    response.data.on('data', (chunk) => {
      downloadedSize += chunk.length
      const progress = (downloadedSize / totalSize) * 100
      const now = Date.now()

      // Envoie les mises à jour de progression toutes les 100ms pour éviter de surcharger l'UI
      if (now - lastProgressUpdate > 100) {
        const bytesPerSecond = ((downloadedSize - lastDownloadedSize) / (now - lastProgressUpdate)) * 1000

        // Vérifier que mainWindow existe et n'est pas détruite avant d'envoyer
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('app-download-progress', {
            appName,
            percent: progress,
            downloaded: downloadedSize,
            total: totalSize,
            bytesPerSecond: Math.round(bytesPerSecond),
          })
        }

        lastProgressUpdate = now
        lastDownloadedSize = downloadedSize
      }
    })

    response.data.pipe(writer)

    return new Promise((resolve, reject) => {
      writer.on('finish', () => {
        // Téléchargement coupé (réseau, antivirus) : un installateur tronqué plante au lancement
        if (totalSize > 0 && downloadedSize !== totalSize) {
          try { fs.unlinkSync(filePath) } catch { /* déjà supprimé */ }
          resolve({ success: false, error: `Téléchargement incomplet (${Math.round(downloadedSize / 1048576)} Mo sur ${Math.round(totalSize / 1048576)} Mo). Réessayez.` })
          return
        }
        resolve({ success: true, filePath })
      })
      writer.on('error', (error) => {
        // Nettoyage en cas d'erreur
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath)
        }
        reject({ success: false, error: error.message })
      })
    })
  } catch (error) {
    console.error('Error downloading app:', error)
    return { success: false, error: error.message }
  }
})

// Codes de sortie des installateurs traduits en langage courant
function messageInstallation(code) {
  const u = code >>> 0
  if (u === 1 || u === 2) return "L'installation a été annulée, ou l'application était ouverte et n'a pas été fermée. Fermez-la et réessayez."
  if (u === 1223) return "Windows a refusé l'autorisation d'installer (fenêtre « Autoriser cette application » refusée)."
  if (u === 0xC0000005) return "L'installateur s'est arrêté brutalement (souvent l'antivirus qui bloque le fichier, ou un téléchargement abîmé). Réessayez ; si ça recommence, prévenez l'administrateur."
  if (u === 0xC0000409 || u === 0xC0000374) return "L'installateur a planté. Réessayez ; si ça recommence, prévenez l'administrateur."
  return 'Installation annulée ou échouée (code ' + code + ', 0x' + u.toString(16).toUpperCase() + ').'
}

ipcMain.handle('install-app', async (event, exePath) => {
  try {
    // Attendre un court instant pour s'assurer que le fichier est complètement fermé
    // après le téléchargement et que l'antivirus a fini de le scanner
    await new Promise(resolve => setTimeout(resolve, 500))

    // Vérifier que le fichier existe et est accessible
    if (!fs.existsSync(exePath)) {
      return { success: false, error: 'Le fichier d\'installation n\'existe pas' }
    }

    // Retry logic pour gérer les cas où le fichier est temporairement verrouillé
    let lastError = null
    const maxRetries = 3

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        // Vérifier que le fichier est lisible
        fs.accessSync(exePath, fs.constants.R_OK)

        // Launch installer automatically
        await new Promise((resolve, reject) => {
          const installer = spawn(exePath, [], { stdio: 'ignore' })
          installer.once('error', reject)
          installer.once('exit', (code) => {
            if (code === 0 || code === 3010) resolve()
            else reject(new Error(messageInstallation(code)))
          })
        })

        return { success: true }
      } catch (error) {
        lastError = error
        console.error(`Error installing app (attempt ${attempt + 1}/${maxRetries}):`, error)

        // Si c'est une erreur EBUSY, attendre un peu plus avant de réessayer
        if (error.code === 'EBUSY' && attempt < maxRetries - 1) {
          await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)))
        } else {
          break
        }
      }
    }

    // Si toutes les tentatives ont échoué
    return {
      success: false,
      error: lastError?.code === 'EBUSY'
        ? 'Le fichier est en cours d\'utilisation. Veuillez fermer tout antivirus qui pourrait le scanner et réessayer.'
        : lastError?.message || 'Erreur inconnue lors du lancement de l\'installateur'
    }
  } catch (error) {
    console.error('Error installing app:', error)
    return { success: false, error: error.message }
  }
})

ipcMain.handle('launch-app', async (event, appData) => {
  try {
    const exePath =
      (await resolveLaunchPath(appData?.id, appData?.name)) ||
      resolveLaunchPathFromDetectionConfig(appData?.detectionConfig, appData?.name, appData?.id)
    if (!exePath) {
      return { success: false, error: 'Executable introuvable' }
    }

    const openError = await shell.openPath(exePath)
    if (openError) {
      return { success: false, error: openError }
    }

    return { success: true }
  } catch (error) {
    console.error('Error launching app:', error)
    return { success: false, error: error.message }
  }
})

// Open external links
ipcMain.handle('open-external', (event, url) => {
  shell.openExternal(url)
})

// ============================================
// APP INFO
// ============================================

ipcMain.handle('get-app-version', () => {
  return app.getVersion()
})

ipcMain.handle('get-user-data-path', () => {
  return userDataPath
})

// ============================================
// DETECTION SERVICE - CEA APP MANIFEST
// ============================================

/**
 * Check if app is installed based on CEA App Manifest detection config
 */
ipcMain.handle('check-app-installation', async (event, detectionConfig) => {
  try {
    const { priority, files, directories, registry } = detectionConfig

    // Check files
    const checkFiles = () => {
      if (!files || files.length === 0) return null

      for (const fileObj of files) {
        const expandedPath = expandEnvPath(fileObj.path)
        if (fs.existsSync(expandedPath)) {
          return {
            isInstalled: true,
            detectedPath: expandedPath,
            detectionMethod: 'file',
          }
        }
      }
      return null
    }

    // Check directories
    const checkDirectories = () => {
      if (!directories || directories.length === 0) return null

      for (const dirObj of directories) {
        const expandedPath = expandEnvPath(dirObj.path)
        if (fs.existsSync(expandedPath)) {
          return {
            isInstalled: true,
            detectedPath: expandedPath,
            detectionMethod: 'directory',
          }
        }
      }
      return null
    }

    // Check registry (Windows only)
    const checkRegistry = () => {
      return new Promise((resolve) => {
        if (process.platform !== 'win32' || !registry || registry.length === 0) {
          resolve(null)
          return
        }

        let foundEntry = null
        let checkedCount = 0

        for (const regObj of registry) {
          const keyPath = regObj.key
          const valueName = regObj.value || ''

          // Parse registry key
          const regQuery = spawn('reg', ['query', keyPath, valueName ? '/v' : '', valueName].filter(Boolean), {
            windowsHide: true,
          })

          let output = ''

          regQuery.stdout.on('data', (data) => {
            output += data.toString()
          })

          regQuery.on('close', (code) => {
            checkedCount++

            if (code === 0 && output.trim()) {
              // Registry key exists
              foundEntry = {
                isInstalled: true,
                detectedPath: keyPath,
                detectionMethod: 'registry',
              }
            }

            // Resolve when all checks are done
            if (checkedCount === registry.length) {
              resolve(foundEntry)
            }
          })

          regQuery.on('error', () => {
            checkedCount++
            if (checkedCount === registry.length) {
              resolve(foundEntry)
            }
          })
        }
      })
    }

    // Check based on priority
    let result = null

    if (priority === 'files') {
      result = checkFiles() || checkDirectories() || (await checkRegistry())
    } else if (priority === 'directories') {
      result = checkDirectories() || checkFiles() || (await checkRegistry())
    } else if (priority === 'registry') {
      result = (await checkRegistry()) || checkFiles() || checkDirectories()
    }

    return result || { isInstalled: false }
  } catch (error) {
    console.error('Error checking app installation:', error)
    return { isInstalled: false, error: error.message }
  }
})
