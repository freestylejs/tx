import type { ThemeMode } from '../scenarios/catalog.js'
import { AdminPage } from './AdminPage.js'

export function AdminScenario({
    id,
    mode,
}: {
    readonly id: string
    readonly mode: ThemeMode
}) {
    if (id !== 'admin-light' && id !== 'admin-dark') {
        throw new Error(`Unsupported admin scenario ${id}`)
    }
    return (
        <AdminPage
            mode={mode}
            sectionProps={{ 'data-scenario': 'admin-panel' }}
        />
    )
}
