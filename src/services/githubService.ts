import { Octokit } from '@octokit/rest'
import type { AppInfo, GitHubRelease } from '../types'
import { fetchCeaAppManifestAuto, manifestToAppInfo } from './ceaAppService'
import { availableBetaVersion, installerAsset, selectRelease, shouldProposeUpdate, type ReleaseChannel } from './releasePolicy'

// Utilise un token GitHub si disponible pour augmenter la limite de rate (5000/h au lieu de 60/h)
// Priorité : localStorage > .env
const getGitHubToken = () => {
  return localStorage.getItem('github_token') || import.meta.env.VITE_GITHUB_TOKEN || undefined
}

const octokit = new Octokit({
  auth: getGitHubToken()
})

const GITHUB_OWNER = 'Matthmusic'

// Liste des repos à scanner pour les cea-app.json
const REPOS_TO_SCAN = [
  'ListX',
  'To-DoX',
  'AUTONUM',
  'RENDEXPRESS',
  'TONTONKAD',
  'CaneFlow',
  'IMGFLEX',
  'RACKULA',
  'NEXUS',
  'nodial_release', // nodial (successeur de TONTONKAD) : dépôt public des installeurs et de la fiche cea-app.json
  'INTERPHONE-CEA', // Interphone CEA : interphone du bureau (surcouche Mumble), fiche cea-app.json + installeurs
  'ocenac_release', // Ocenac : dépôt public des installeurs et de la fiche cea-app.json (code privé)
]

// Fallback: Liste des apps connues (si pas de cea-app.json)
const KNOWN_APPS = [
  {
    id: 'listx',
    repo: 'ListX',
    name: 'ListX',
    category: 'Productivité',
    description: 'Génération et gestion de listings de documents techniques avec exports PDF/Excel',
    shortDescription: 'Génération et gestion de listings de documents techniques'
  },
  {
    id: 'todox',
    repo: 'To-DoX',
    name: 'To-DoX',
    category: 'Productivité',
    description: 'Application Kanban intelligente pour la gestion de tâches avec priorités et deadlines',
    shortDescription: 'Gestion de tâches Kanban avec priorités et deadlines'
  },
  {
    id: 'autonum',
    repo: 'AUTONUM',
    name: 'AUTONUM',
    category: 'Utilitaires',
    description: 'Renommage automatique de fichiers en masse avec numérotation séquentielle',
    shortDescription: 'Renommage automatique de fichiers avec numérotation'
  },
  {
    id: 'rendexpress',
    repo: 'RENDEXPRESS',
    name: 'RENDEXPRESS',
    category: 'Utilitaires',
    description: "Générateur d'arborescence de dossiers avec exports HTML et texte pour emails",
    shortDescription: "Génération d'arborescence pour copier-coller dans les emails"
  },
  {
    id: 'tontonkad',
    repo: 'TONTONKAD',
    name: 'TONTONKAD',
    category: 'Professionnel',
    description: 'Simulation et optimisation de fourreaux électriques multitubulaires',
    shortDescription: 'Dimensionnement de chemins de câbles avec rendu 2D'
  },
  {
    id: 'rackula',
    repo: 'RACKULA',
    name: 'RACKULA',
    category: 'Productivité',
    description: 'Application de gestion et organisation pour la productivité',
    shortDescription: 'Gestion et organisation pour la productivité'
  },
  {
    id: 'nexus',
    repo: 'NEXUS',
    name: 'NEXUS',
    category: 'Utilitaires',
    description: 'Utilitaire polyvalent pour les besoins du quotidien',
    shortDescription: 'Utilitaire polyvalent'
  },
]

const releaseCache = new Map<string, { expires: number; request: Promise<GitHubRelease[]> }>()

/** Fetch release metadata only; experimental installation always needs explicit selection. */
export async function fetchChannelRelease(repo: string, channel: ReleaseChannel, owner = GITHUB_OWNER): Promise<GitHubRelease | null> {
  const key = owner + '/' + repo
  let cached = releaseCache.get(key)
  if (!cached || cached.expires <= Date.now()) {
    const request = octokit.paginate(octokit.repos.listReleases, { owner, repo, per_page: 100 }) as Promise<GitHubRelease[]>
    cached = { expires: Date.now() + 300000, request }
    releaseCache.set(key, cached)
    request.catch(() => { if (releaseCache.get(key)?.request === request) releaseCache.delete(key) })
  }
  return selectRelease(await cached.request, channel)
}

export async function fetchLatestRelease(repo: string): Promise<GitHubRelease | null> {
  try {
    const { data } = await octokit.repos.getLatestRelease({
      owner: GITHUB_OWNER,
      repo,
    })
    return selectRelease([data as GitHubRelease], 'stable')
  } catch (error) {
    // No releases found
    if ((error as any).status === 404) {
      return null
    }
    console.error(`Error fetching latest release for ${repo}:`, error)
    throw error
  }
}

/**
 * Build app catalog from GitHub repos using cea-app.json manifests
 * Falls back to hardcoded KNOWN_APPS if manifest not found
 */
export async function buildAppCatalog(): Promise<AppInfo[]> {
  const apps: AppInfo[] = []

  for (const repo of REPOS_TO_SCAN) {
    try {
      // Essaye de récupérer le manifest cea-app.json
      const manifest = await fetchCeaAppManifestAuto(GITHUB_OWNER, repo)

      if (manifest) {
        // Utilise les infos du manifest
        const appInfo = manifestToAppInfo(manifest, GITHUB_OWNER, repo)
        // A manifest on main can describe an unreleased/dev build. Releases alone
        // decide which installer is offered by default.
        const stable = await fetchLatestRelease(repo).catch(() => null)
        const beta = await fetchChannelRelease(repo, 'beta').catch(() => null)
        const asset = stable ? installerAsset(stable) : undefined
        apps.push({ ...appInfo, betaVersion: availableBetaVersion(beta?.tag_name, stable?.tag_name), latestVersion: stable?.tag_name, downloadUrl: asset?.browser_download_url,
          latestReleaseDate: stable?.published_at, releaseNotes: stable?.body, fileSize: asset?.size })
        console.log(`✓ Loaded ${repo} from cea-app.json manifest`)
      } else {
        // Fallback: utilise les infos hardcodées + fetch release
        console.warn(`⚠ No cea-app.json found for ${repo}, using fallback`)
        const knownApp = KNOWN_APPS.find(app => app.repo === repo)

        if (knownApp) {
          const release = await fetchLatestRelease(repo)
          const beta = await fetchChannelRelease(repo, 'beta').catch(() => null)
          const exeAsset = release ? installerAsset(release) : undefined

          apps.push({
            id: knownApp.id,
            name: knownApp.name,
            description: knownApp.description,
            shortDescription: knownApp.shortDescription,
            repo: knownApp.repo,
            owner: GITHUB_OWNER,
            repoUrl: `https://github.com/${GITHUB_OWNER}/${knownApp.repo}`,
            category: knownApp.category,
            betaVersion: availableBetaVersion(beta?.tag_name, release?.tag_name),
            latestVersion: release?.tag_name,
            latestReleaseDate: release?.published_at,
            downloadUrl: exeAsset?.browser_download_url,
            releaseNotes: release?.body,
            fileSize: exeAsset?.size,
          })
        }
      }
    } catch (error) {
      console.error(`Error processing ${repo}:`, error)
      // Ajoute l'app sans infos de release
      const knownApp = KNOWN_APPS.find(app => app.repo === repo)
      if (knownApp) {
        apps.push({
          id: knownApp.id,
          name: knownApp.name,
          description: knownApp.description,
          shortDescription: knownApp.shortDescription,
          repo: knownApp.repo,
          owner: GITHUB_OWNER,
          repoUrl: `https://github.com/${GITHUB_OWNER}/${knownApp.repo}`,
          category: knownApp.category,
        })
      }
    }
  }

  return apps
}

/**
 * Check for updates for a specific app
 */
export async function checkForAppUpdate(repo: string, currentVersion: string): Promise<{
  hasUpdate: boolean
  latestVersion?: string
  downloadUrl?: string
  releaseNotes?: string
}> {
  try {
    const release = await fetchLatestRelease(repo)

    if (!release) {
      return { hasUpdate: false }
    }

    const latestVersion = release.tag_name
    const hasUpdate = shouldProposeUpdate(currentVersion, latestVersion)

    if (!hasUpdate) {
      return { hasUpdate: false }
    }

    const exeAsset = installerAsset(release)

    return {
      hasUpdate: true,
      latestVersion,
      downloadUrl: exeAsset?.browser_download_url,
      releaseNotes: release.body,
    }
  } catch (error) {
    console.error(`Error checking update for ${repo}:`, error)
    return { hasUpdate: false }
  }
}
