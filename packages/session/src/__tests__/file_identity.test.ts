/**
 * Core tier: files matched by the file, not by its name (architecture §8; session reference D). A symbolic link and its target
 * are one file under either name; a link retargeted after a first match is followed where it points now; and a
 * proposal's bytes are read under any name of the file, the last update to the file winning, and a name read that
 * points elsewhere since is a move.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { FileIdentity, FileOverlay } from '../pipeline/file_identity.ts'

/** A project with `a.json` and `b.json`, and `link.json` pointing at `a.json`. */
function linked() {
    const root = tempProject({
        'a.json': '{ "color": "red" }\n',
        'b.json': '{ "color": "red" }\n',
        'alpha.css': '',
        'beta.css': '',
    })
    const file = (name: string) => path.join(root, name)
    fs.symlinkSync('a.json', file('link.json'))
    /** Points `link.json` at `target`, replacing it in one rename. */
    const retarget = (target: string) => {
        fs.symlinkSync(target, file('next.json'))
        fs.renameSync(file('next.json'), file('link.json'))
    }
    return { file, retarget }
}

describe('FileIdentity', () => {
    test('a link and its target are one file under either name; another file is not', () => {
        const { file } = linked()
        const byLink = new FileIdentity([file('link.json')])
        const byTarget = new FileIdentity([file('a.json')])
        assert.ok(byLink.includes(file('a.json')))
        assert.ok(byTarget.includes(file('link.json')))
        assert.ok(!byLink.includes(file('b.json')))
    })

    test('a link retargeted after a first match is followed where it points now', () => {
        const { file, retarget } = linked()
        const identity = new FileIdentity([file('link.json')])
        assert.ok(identity.includes(file('a.json')))
        retarget('b.json')
        assert.ok(identity.includes(file('b.json')), 'the new target')
        assert.ok(!identity.includes(file('a.json')), 'not the old one')
    })
})

describe('FileOverlay', () => {
    test("an update's bytes are read through a link to the file, and only for that file", () => {
        const { file } = linked()
        const overlay = new FileOverlay()
        overlay.set(file('a.json'), 'proposed')
        assert.equal(overlay.get(file('link.json')), 'proposed')
        assert.ok(overlay.has(file('link.json')))
        assert.equal(overlay.get(file('b.json')), undefined)
        assert.deepEqual([...overlay.keys()], [file('a.json')])
    })

    test('a batch naming one file through a link, then by itself, reads as its last update under either name', () => {
        const { file } = linked()
        const overlay = new FileOverlay()
        // As admission keys them: each update under the file's real path, and under the path as written.
        overlay.set(file('a.json'), 'first')
        overlay.set(file('link.json'), 'first')
        overlay.set(file('a.json'), 'last')
        assert.equal(overlay.get(file('link.json')), 'last')
        assert.equal(overlay.get(file('a.json')), 'last')
    })

    test('a name it was read under that points at another file since is a move; other reads are not', () => {
        const { file, retarget } = linked()
        const overlay = new FileOverlay()
        overlay.set(file('a.json'), 'proposed')
        assert.equal(overlay.get(file('link.json')), 'proposed')
        assert.equal(overlay.get(file('b.json')), undefined)
        assert.ok(!overlay.moved(), 'nothing moved yet')
        retarget('b.json')
        assert.ok(overlay.moved(), 'the link read as a.json reads b.json now')
    })
})
