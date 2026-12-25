import { useState } from 'react'
import { TokenGate } from './components/Gates.js'
import { launchToken } from './lib/connection.js'
import { Playground } from './Playground.js'

export function App() {
    const [token, setToken] = useState(launchToken)
    if (!token) return <TokenGate onToken={setToken} />
    return <Playground token={token} onUnauthorized={() => setToken(null)} />
}
