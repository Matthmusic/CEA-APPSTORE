import { useEffect, useState, type DragEvent } from 'react'
import { Filter, RefreshCw, Loader2, AlertCircle, GripVertical, RotateCcw } from 'lucide-react'
import { useAppStore } from '../context/AppStoreContext'
import type { AppWithStatus } from '../types'
import AppCard from '../components/AppCard'
import EmptyState from '../components/EmptyState'
import ceaLogo from '../img/CEA-APPSTOREBLANC.svg'
import { isArchivedApp } from '../config/archives'
import { getCatalogWarning } from '../services/githubService'

interface CatalogPageProps {
  onReportTicket?: (app: AppWithStatus) => void
  onRefreshAttentionChange?: (needsAttention: boolean) => void
}

export default function CatalogPage({ onRefreshAttentionChange, onReportTicket }: CatalogPageProps) {
  const {
    apps,
    filteredApps,
    loading,
    error,
    installError,
    clearInstallError,
    filter,
    searchQuery,
    refreshCatalog,
    downloadAndInstallApp,
    launchInstalledApp,
    reorderApps,
    resetOrder,
  } = useAppStore()

  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)

  // Les applications archivées sont rangées en bas, hors de la grille principale.
  const activeApps = filteredApps.filter((a) => !isArchivedApp(a.id))
  const archivedApps = filteredApps.filter((a) => isArchivedApp(a.id))

  const canDrag = filter === 'all' && searchQuery.trim() === ''

  const handleDragStart = (id: string) => setDraggedId(id)

  const handleDragOver = (e: DragEvent, id: string) => {
    e.preventDefault()
    if (draggedId && draggedId !== id) setDragOverId(id)
  }

  const handleDragEnd = () => {
    setDraggedId(null)
    setDragOverId(null)
  }

  const handleDrop = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      handleDragEnd()
      return
    }
    const currentOrder = activeApps.map(a => a.id)
    const fromIndex = currentOrder.indexOf(draggedId)
    const toIndex = currentOrder.indexOf(targetId)
    const newOrder = [...currentOrder]
    newOrder.splice(fromIndex, 1)
    newOrder.splice(toIndex, 0, draggedId)
    reorderApps(newOrder)
    handleDragEnd()
  }

  useEffect(() => {
    if (!onRefreshAttentionChange) return

    const shouldBlink =
      !loading &&
      (Boolean(error) || (apps.length === 0 && filter === 'all' && searchQuery.trim() === ''))

    onRefreshAttentionChange(shouldBlink)
  }, [apps.length, error, filter, loading, onRefreshAttentionChange, searchQuery])

  const handleRefresh = () => {
    refreshCatalog()
  }

  return (
    <div className="h-full flex flex-col bg-dark-bg">
      {/* Header */}
      <div className="px-8 pt-4 pb-3 border-b border-dark-border">
        <div className="flex flex-col items-center mb-3">
          <img
            src={ceaLogo}
            alt="CEA AppStore"
            className="w-48 h-20 opacity-90 mb-2"
          />
          <div className="text-center">
            <h1 className="text-2xl font-bold text-white mb-1">
              Catalogue d'applications
            </h1>
            <p className="text-sm text-gray-500">
              Installez et mettez à jour vos applications CEA
            </p>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-8 py-6">
        {/* Loading */}
        {loading && (
          <div className="flex flex-col items-center justify-center h-full">
            <img src={ceaLogo} alt="CEA AppStore" className="w-16 h-16 mb-4 opacity-20 animate-pulse" />
            <Loader2 size={48} className="text-primary animate-spin mb-4" />
            <p className="text-gray-500">Chargement du catalogue...</p>
          </div>
        )}

        {/* Error */}
        {error && !loading && (
          <div className="flex flex-col items-center justify-center h-full">
            <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-6 max-w-md">
              <div className="flex items-center gap-3 mb-2">
                <AlertCircle size={24} className="text-red-500" />
                <h3 className="text-lg font-semibold text-red-500">Erreur</h3>
              </div>
              <p className="text-sm text-gray-400">{error}</p>
              <button onClick={handleRefresh} className="btn-primary mt-4 w-full">
                Réessayer
              </button>
            </div>
          </div>
        )}

        {/* Échec d'installation ou de lancement : bandeau refermable, le catalogue reste affiché */}
        {!loading && installError && (
          <div role="alert" className="mb-4 mx-auto max-w-3xl flex items-start gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-red-400" />
            <span className="flex-1"><strong>{installError.appName} :</strong> {installError.message}</span>
            <button onClick={clearInstallError} className="shrink-0 rounded px-2 py-0.5 text-red-200 hover:bg-red-500/20">Fermer</button>
          </div>
        )}

        {/* Avertissement : catalogue partiel ou périmé (limite de l'API GitHub, réseau) */}
        {!loading && getCatalogWarning() && (
          <div className="mb-4 mx-auto max-w-3xl flex items-center gap-3 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-200">
            <AlertCircle size={18} className="shrink-0 text-yellow-400" />
            <span>{getCatalogWarning()}</span>
          </div>
        )}

        {/* Apps Grid */}
        {!loading && !error && (
          <>
            {filteredApps.length === 0 ? (
              <EmptyState
                title="Catalogue vide"
                description="Aucune application disponible pour le moment"
                icon={<Filter size={48} />}
                showLogo={true}
              />
            ) : (
              <>
                <div className="mb-4 flex items-center justify-center gap-4">
                  <div className="text-sm text-gray-400 font-medium">
                    {activeApps.length} application{activeApps.length > 1 ? 's' : ''} disponible{activeApps.length > 1 ? 's' : ''}
                  </div>
                  <button
                    onClick={handleRefresh}
                    disabled={loading}
                    className="btn-secondary flex items-center gap-2 disabled:opacity-50"
                  >
                    <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
                    Actualiser
                  </button>
                </div>
                {canDrag && (
                  <div className="mb-4 flex items-center justify-center gap-2 text-xs text-gray-600">
                    <GripVertical size={12} />
                    <span>Glissez les cartes pour réorganiser</span>
                    <button
                      onClick={resetOrder}
                      className="ml-1 flex items-center gap-1 text-gray-600 hover:text-gray-400 transition-colors"
                      title="Réinitialiser l'ordre"
                    >
                      <RotateCcw size={11} />
                      Réinitialiser
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-5 gap-6 mx-auto">
                  {activeApps.map((app) => (
                    <AppCard
                      key={app.id}
                      app={app}
                      onInstall={downloadAndInstallApp}
                      onLaunch={launchInstalledApp}
                  onReportTicket={onReportTicket}
                      draggable={canDrag}
                      isDragging={draggedId === app.id}
                      isDragOver={dragOverId === app.id}
                      onDragStart={() => handleDragStart(app.id)}
                      onDragOver={(e) => handleDragOver(e, app.id)}
                      onDragEnd={handleDragEnd}
                      onDrop={() => handleDrop(app.id)}
                    />
                  ))}
                </div>
                {archivedApps.length > 0 && (
                  <section className="mt-10 pt-6 border-t border-dark-border" aria-label="Archives">
                    <div className="mb-4 flex items-center justify-center gap-3">
                      <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500">Archives</h2>
                      <span className="text-xs text-gray-600">
                        {archivedApps.length} application{archivedApps.length > 1 ? 's' : ''} qui ne sont plus développées
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-6 mx-auto opacity-70">
                      {archivedApps.map((app) => (
                        <AppCard
                          key={app.id}
                          app={app}
                          onInstall={downloadAndInstallApp}
                          onLaunch={launchInstalledApp}
                          onReportTicket={onReportTicket}
                          draggable={false}
                          isDragging={false}
                          isDragOver={false}
                          onDragStart={() => {}}
                          onDragOver={() => {}}
                          onDragEnd={() => {}}
                          onDrop={() => {}}
                        />
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
