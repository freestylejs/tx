#!/usr/bin/env node
import { processIo, runCli } from '@tailwind-x/cli'
import { TX_VERSION } from './version.ts'

process.exitCode = await runCli(process.argv.slice(2), {
    version: TX_VERSION,
    io: processIo,
    cwd: process.cwd(),
    env: process.env,
    isTTY: process.stdout.isTTY === true,
})
