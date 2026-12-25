import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import {
    type ScenarioDefinition,
    scenarioById,
    scenarios,
} from '../../scenarios/catalog.js'
import '../styles.css'
import { PlaygroundApp } from './PlaygroundApp.js'

declare global {
    interface Window {
        txPlaygroundCatalog?: readonly ScenarioDefinition[]
    }
}

const container = document.querySelector('#root')
if (!(container instanceof HTMLElement)) {
    throw new Error('Tailwind-X Playground root element is missing')
}

const pageInstance =
    typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random()}`
const requestedId = new URLSearchParams(window.location.search).get('scenario')
const scenario = requestedId === null ? null : scenarioById(requestedId)
if (scenario?.entry !== undefined && scenario.entry !== 'app') {
    throw new Error(
        `Scenario ${scenario.id} belongs to ${scenario.entry}, not the app entry`
    )
}

window.txPlaygroundCatalog = scenarios

createRoot(container).render(
    <StrictMode>
        <PlaygroundApp
            pageInstance={pageInstance}
            catalog={scenarios}
            scenario={scenario}
        />
    </StrictMode>
)
