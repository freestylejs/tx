/**
 * The support table: `>=x.y.z [<x.y.z]` ranges over release versions, a prerelease below its release,
 * and the status `tx doctor` reports for each host package.
 */
import assert from 'node:assert/strict'
import {
    ReleaseVersion,
    SUPPORTED_HOSTS,
    SupportRange,
    supportStatusOf,
} from '@tailwind-x/model'
import { test } from 'vitest'

test('a bounded range holds its lower bound and excludes its upper bound and every prerelease', () => {
    const range = new SupportRange('>=8.0.0 <9.0.0')
    assert.equal(range.includes('8.0.0'), true)
    assert.equal(range.includes('8.12.3'), true)
    assert.equal(range.includes('9.0.0'), false)
    assert.equal(range.includes('9.0.0-beta.1'), false)
    assert.equal(range.includes('8.3.0-beta.1'), false)
    assert.equal(range.includes('8.0.0-beta.1'), false)
    assert.equal(range.includes('7.4.9'), false)
    assert.equal(range.includes('latest'), false)
})

test('an open range has no upper bound', () => {
    const range = new SupportRange('>=9.0.0')
    assert.equal(range.includes('9.0.0'), true)
    assert.equal(range.includes('10.2.0'), true)
    assert.equal(range.includes('8.57.1'), false)
})

test('a range of another form is refused when the table is built', () => {
    assert.throws(() => new SupportRange('^8.0.0'), /is not ">=x\.y\.z"/u)
    assert.throws(() => new SupportRange('>=8.0.0 <nine'), /is not/u)
})

test('versions compare numerically, a prerelease below its release, a build tag ignored', () => {
    const of = (text: string) => ReleaseVersion.parse(text)!
    assert.ok(of('8.10.0').compare(of('8.9.9')) > 0)
    assert.ok(of('9.0.0-rc.1').compare(of('9.0.0')) < 0)
    assert.ok(of('9.0.0-alpha.1').compare(of('9.0.0-beta.1')) < 0)
    assert.equal(of('9.0.0+build.5').compare(of('9.0.0')), 0)
    assert.equal(ReleaseVersion.parse('9.0'), null)
})

test('doctor reports a host as supported, unsupported or not installed', () => {
    const vite = SUPPORTED_HOSTS.find((host) => host.name === 'vite')!
    assert.equal(supportStatusOf(vite, '8.2.1'), 'supported')
    assert.equal(supportStatusOf(vite, '7.3.0'), 'unsupported')
    assert.equal(supportStatusOf(vite, null), 'not installed')
})
