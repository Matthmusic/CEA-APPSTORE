// Applications rangées en bas du catalogue, dans la section « Archives » (identifiants des cea-app.json).
export const ARCHIVED_APP_IDS: readonly string[] = ['listx', 'autonum']

export const isArchivedApp = (id: string): boolean => ARCHIVED_APP_IDS.includes(id)
