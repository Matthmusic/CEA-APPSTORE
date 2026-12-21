import { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react'
import type { AppWithStatus, FilterType } from '../types'
import { buildAppCatalog, checkForAppUpdate } from '../services/githubService'
import { shouldProposeUpdate } from '../services/releasePolicy'

interface AppStoreContextType {
  apps: AppWithStatus[]
  loading: boolean
  error: string | null
  // Échec d'installation d'une application : affiché en bandeau, le catalogue reste visible
  installError: { appName: string; message: string } | null
  clearInstallError: () => void
  filter: FilterType
  searchQuery: string
  setFilter: (filter: FilterType) => void
  setSearchQuery: (query: string) => void
  refreshCatalog: () => Promise<void>
  downloadAndInstallApp: (app: AppWithStatus) => Promise<void>
  launchInstalledApp: (app: AppWithStatus) => Promise<void>
  checkForUpdates: () => Promise<void>
  filteredApps: AppWithStatus[]
  reorderApps: (newOrder: string[]) => void
  resetOrder: () => void
}

const AppStoreContext = createContext<AppStoreContextType | undefined>(undefined)

export function useAppStore() {
  const context = useContext(AppStoreContext)
  if (!context) {
    throw new Error('useAppStore must be used within AppStoreProvider')
  }
  return context
}

interface AppStoreProviderProps {
  children: ReactNode
}

export function AppStoreProvider({ children }: AppStoreProviderProps) {
  const [apps, setApps] = useState<AppWithStatus[]>([])
  const appsRef = useRef(apps)
  useEffect(() => { appsRef.current = apps }, [apps])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [installError, setInstallError] = useState<{ appName: string; message: string } | null>(null)
  const [filter, setFilter] = useState<FilterType>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [appOrder, setAppOrder] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('app_order')
      return saved ? JSON.parse(saved) : []
    } catch {
      return []
    }
  })

  const reorderApps = (newOrder: string[]) => {
    setAppOrder(newOrder)
    localStorage.setItem('app_order', JSON.stringify(newOrder))
  }

  const resetOrder = () => {
    setAppOrder([])
    localStorage.removeItem('app_order')
  }

  // Load catalog on mount
  useEffect(() => {
    loadCatalog()

    // Setup background update checker (every 30 minutes)
    const interval = setInterval(() => {
      checkForUpdates()
    }, 30 * 60 * 1000)

    return () => clearInterval(interval)
  }, [])

  // Listen to download progress
  useEffect(() => {
    if (!window.electronAPI) return

    window.electronAPI.onAppDownloadProgress((data) => {
      setApps((prev) =>
        prev.map((app) =>
          app.name === data.appName
            ? {
                ...app,
                isDownloading: true,
                downloadProgress: data.percent,
                downloadSpeed: data.bytesPerSecond
              }
            : app
        )
      )
    })

    return () => {
      window.electronAPI.removeAllListeners('app-download-progress')
    }
  }, [])

  async function loadCatalog() {
    try {
      setLoading(true)
      setError(null)

      // Fetch from GitHub
      const catalog = await buildAppCatalog()

      // Get installed apps
      const installedData = await window.electronAPI.getInstalledApps()

      // Merge data
      const appsWithStatus = await Promise.all(
        catalog.map(async (app) => {
          const installedInfo = installedData.apps[app.id]
          const installed = !!installedInfo

          const canUpdate = installed && !!app.latestVersion && shouldProposeUpdate(installedInfo.version, app.latestVersion)

          return {
            ...app,
            installed,
            currentVersion: installedInfo?.version,
            canUpdate,
            isDownloading: false,
            downloadProgress: 0,
          } as AppWithStatus
        })
      )

      setApps(appsWithStatus)
    } catch (err) {
      console.error('Error loading catalog:', err)
      setError('Impossible de charger le catalogue des applications')
    } finally {
      setLoading(false)
    }
  }

  async function refreshCatalog() {
    await loadCatalog()
  }

  async function checkForUpdates() {
    try {
      const installedData = await window.electronAPI.getInstalledApps()

      const results = await Promise.all(appsRef.current.map(async app => {
        const installedInfo = installedData.apps[app.id]
        if (!installedInfo || !app.repo || app.isDownloading) return null
        const update = await checkForAppUpdate(app.repo, installedInfo.version)
        return { id: app.id, version: installedInfo.version, update }
      }))
      setApps(previous => previous.map(app => {
        const result = results.find(item => item?.id === app.id)
        // Do not overwrite a concurrent installation or a newly selected version.
        if (!result || app.isDownloading || app.currentVersion !== result.version) return app
        return result.update.hasUpdate
          ? { ...app, latestVersion: result.update.latestVersion, downloadUrl: result.update.downloadUrl,
              releaseNotes: result.update.releaseNotes, canUpdate: true }
          : { ...app, canUpdate: false }
      }))
    } catch (err) {
      console.error('Error checking for updates:', err)
    }
  }

  async function downloadAndInstallApp(app: AppWithStatus) {
    if (!app.downloadUrl) {
      setInstallError({ appName: app.name, message: 'Installation impossible : URL de téléchargement introuvable.' })
      return
    }

    try {
      setInstallError(null)

      // Mark as downloading
      setApps((prev) =>
        prev.map((a) =>
          a.id === app.id ? { ...a, isDownloading: true, downloadProgress: 0 } : a
        )
      )

      // Download
      const result = await window.electronAPI.downloadApp(app.downloadUrl, app.name)

      if (!result.success || !result.filePath) {
        throw new Error(result.error || 'Échec du téléchargement')
      }

      // Install
      const installResult = await window.electronAPI.installApp(result.filePath)

      if (!installResult.success) {
        throw new Error(installResult.error || "Échec de l'installation")
      }

      // Save to installed apps
      await window.electronAPI.saveInstalledApp({
        id: app.id,
        version: app.latestVersion || 'unknown',
      })

      // Update state
      setApps((prev) =>
        prev.map((a) =>
          a.id === app.id
            ? {
                ...a,
                installed: true,
                currentVersion: app.latestVersion,
                canUpdate: !!a.latestVersion && shouldProposeUpdate(app.latestVersion || '', a.latestVersion),
                isDownloading: false,
                downloadProgress: 100,
              }
            : a
        )
      )
    } catch (err) {
      console.error('Error downloading/installing app:', err)
      setInstallError({ appName: app.name, message: 'Installation impossible. ' + (err as Error).message })

      // Reset downloading state
      setApps((prev) =>
        prev.map((a) =>
          a.id === app.id ? { ...a, isDownloading: false, downloadProgress: 0 } : a
        )
      )
    }
  }

  async function launchInstalledApp(app: AppWithStatus) {
    try {
      setInstallError(null)
      const result = await window.electronAPI.launchApp({
        id: app.id,
        name: app.name,
        detectionConfig: app.detectionConfig,
      })
      if (!result.success) {
        throw new Error(result.error || "Echec du lancement de l'application")
      }
    } catch (err) {
      console.error('Error launching app:', err)
      setInstallError({ appName: app.name, message: 'Lancement impossible. ' + (err as Error).message })
    }
  }

  // Filter apps
  const filteredApps = apps
    .filter((app) => {
      // Apply filter
      if (filter === 'installed' && !app.installed) return false
      if (filter === 'updates' && !app.canUpdate) return false

      // Apply search
      if (searchQuery) {
        const query = searchQuery.toLowerCase()
        return (
          app.name.toLowerCase().includes(query) ||
          app.description.toLowerCase().includes(query) ||
          app.category.toLowerCase().includes(query)
        )
      }

      return true
    })
    .sort((a, b) => {
      const posA = appOrder.indexOf(a.id)
      const posB = appOrder.indexOf(b.id)
      if (posA === -1 && posB === -1) return 0
      if (posA === -1) return 1
      if (posB === -1) return -1
      return posA - posB
    })

  const value: AppStoreContextType = {
    apps,
    loading,
    error,
    installError,
    clearInstallError: () => setInstallError(null),
    filter,
    searchQuery,
    setFilter,
    setSearchQuery,
    refreshCatalog,
    downloadAndInstallApp,
    launchInstalledApp,
    checkForUpdates,
    filteredApps,
    reorderApps,
    resetOrder,
  }

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>
}
