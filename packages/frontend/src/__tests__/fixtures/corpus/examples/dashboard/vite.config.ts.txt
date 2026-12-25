import react from '@vitejs/plugin-react'
import tx from '@tailwind-x/core/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [tx(), react()] })
