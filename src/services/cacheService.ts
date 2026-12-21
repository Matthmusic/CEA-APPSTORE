// Cache persistant (localStorage) pour les appels GitHub : évite d'épuiser la limite de l'API
// (60 appels par heure et par adresse IP sans jeton, partagée par tout un bureau) et permet
// d'afficher le dernier état connu quand GitHub refuse ou que le réseau manque.
interface Entree<T> {
  t: number // date d'enregistrement (ms)
  data: T
}

const PREFIXE = 'cea_cache:'

export interface ResultatCache<T> {
  data: T
  perime: boolean // vrai si la donnée vient du cache après un échec de la mise à jour
}

function lire<T>(cle: string): Entree<T> | null {
  try {
    const brut = localStorage.getItem(PREFIXE + cle)
    return brut ? (JSON.parse(brut) as Entree<T>) : null
  } catch {
    return null
  }
}

function ecrire<T>(cle: string, data: T) {
  try {
    localStorage.setItem(PREFIXE + cle, JSON.stringify({ t: Date.now(), data } satisfies Entree<T>))
  } catch {
    // quota plein ou stockage indisponible : le cache est facultatif
  }
}

/**
 * Renvoie la donnée du cache si elle a moins de `ttlMs`, sinon appelle `charger`.
 * Si `charger` échoue, renvoie la dernière donnée connue (marquée périmée) ; sans cache, relance l'erreur.
 */
export async function avecCache<T>(cle: string, ttlMs: number, charger: () => Promise<T>): Promise<ResultatCache<T>> {
  const connu = lire<T>(cle)
  if (connu && Date.now() - connu.t < ttlMs) return { data: connu.data, perime: false }
  try {
    const data = await charger()
    ecrire(cle, data)
    return { data, perime: false }
  } catch (erreur) {
    if (connu) return { data: connu.data, perime: true }
    throw erreur
  }
}

/** Limite de requêtes GitHub atteinte (403 ou 429) ? */
export function estLimiteGitHub(erreur: unknown): boolean {
  const status = (erreur as { status?: number })?.status
  return status === 403 || status === 429
}
