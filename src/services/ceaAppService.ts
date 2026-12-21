import type { CeaAppManifest, AppInfo } from '../types'
import { createDetectionConfig } from './detectionService'

import { avecCache } from './cacheService'

/**
 * Fetch cea-app.json from a GitHub repository.
 * Lu sur raw.githubusercontent.com : ces lectures ne comptent pas dans la limite de l'API GitHub
 * (60 appels par heure et par adresse IP sans jeton), contrairement à repos.getContent.
 * Le dernier manifeste connu est gardé en cache et sert si le réseau ou GitHub échoue.
 */
export async function fetchCeaAppManifest(
  owner: string,
  repo: string,
  branch: string = 'main'
): Promise<CeaAppManifest | null> {
  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/cea-app.json`
  const { data } = await avecCache<CeaAppManifest | null>(`manifest:${owner}/${repo}@${branch}`, 10 * 60 * 1000, async () => {
    const reponse = await fetch(url, { cache: 'no-cache' })
    if (reponse.status === 404) {
      console.warn(`cea-app.json not found in ${owner}/${repo} (${branch})`)
      return null
    }
    if (!reponse.ok) throw new Error(`cea-app.json ${owner}/${repo} : HTTP ${reponse.status}`)
    return (await reponse.json()) as CeaAppManifest
  })
  return data
}

/**
 * Try to fetch from main or master branch
 */
export async function fetchCeaAppManifestAuto(
  owner: string,
  repo: string
): Promise<CeaAppManifest | null> {
  // Essaye d'abord main
  let manifest = await fetchCeaAppManifest(owner, repo, 'main')

  // Si pas trouvé, essaye master
  if (!manifest) {
    manifest = await fetchCeaAppManifest(owner, repo, 'master')
  }

  return manifest
}

/**
 * Convert CEA App Manifest to AppInfo
 */
export function manifestToAppInfo(
  manifest: CeaAppManifest,
  owner: string,
  repo: string
): AppInfo {
  const logoUrl = manifest.resources?.logo?.url || undefined
  console.log(`[${manifest.app.name}] logo URL: ${logoUrl ?? '(none)'}`)

  return {
    id: manifest.app.id,
    name: manifest.app.name,
    description: manifest.app.description.long,
    shortDescription: manifest.app.description.short,
    repo,
    owner,
    repoUrl: manifest.metadata.repository.url,
    icon: logoUrl,
    category: manifest.metadata.category,
    latestVersion: manifest.app.version,
    latestReleaseDate: manifest.changelog[manifest.app.version]?.date,
    downloadUrl: manifest.installation.downloadUrl,
    releaseNotes: manifest.changelog[manifest.app.version]?.changes.join('\n'),
    detectionConfig: createDetectionConfig(manifest),
  }
}

