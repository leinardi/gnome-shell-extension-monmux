/*
 * This file is part of the monmux GNOME Shell extension.
 *
 * Copyright (c) 2026 Roberto Leinardi
 *
 * The monmux GNOME Shell extension is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * The monmux GNOME Shell extension is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import {MINIMUM, VersionState, checkVersion, compare, parse} from '../src/lib/version.js';
import {assertDeepEqual, assertEqual, describe, fail, it} from './harness.js';

/**
 * The client's result for a `version --json` that decoded.
 *
 * @param {string} version What the document reported.
 * @returns {{kind: string, doc: {version: string}}} An `ok` result.
 */
function ok(version) {
    return {kind: 'ok', doc: {version}};
}

/**
 * Parse a version the test knows is well formed.
 *
 * @param {string} version The version string.
 * @returns {{major: number, minor: number, patch: number}} Its components.
 */
function mustParse(version) {
    const parsed = parse(version);
    if (parsed === null)
        return fail(`${version} did not parse`);

    return parsed;
}

describe('parse', () => {
    it('reads a plain semantic version, as monmux 1.0 reports it', () => {
        assertDeepEqual(parse('1.0.0'), {major: 1, minor: 0, patch: 0});
        assertDeepEqual(parse('1.20.3'), {major: 1, minor: 20, patch: 3});
    });

    it('reads the version before a git describe suffix', () => {
        // monmux documents `1.0.0-4-gabc123def456` as a build made after the
        // 1.0.0 tag. Reading it as a prerelease, below 1.0.0, would call a local
        // build of the newest source too old.
        assertDeepEqual(parse('1.0.0-4-gabc123def456'), {major: 1, minor: 0, patch: 0});
    });

    it('refuses everything else', () => {
        // A leading `v` was monmux 0.x's; 1.0 never prints one.
        for (const value of ['dev', '', 'v', '1.0', '1.0.0.1', 'x1.0.0', 'v1.0.0', '1.0.0-rc1', '1.0.0-4-gabc-dirty'])
            assertEqual(parse(value), null, value);
    });

    it('ignores surrounding whitespace', () => {
        assertDeepEqual(parse('  1.0.0\n'), {major: 1, minor: 0, patch: 0});
    });

    it('refuses a value that is not a string', () => {
        for (const value of [null, undefined, 42, {}])
            assertEqual(parse(/** @type {any} */ (value)), null, String(value));
    });
});

describe('compare', () => {
    it('orders by major, then minor, then patch', () => {
        const older = mustParse('0.10.0');
        const newer = mustParse('1.0.0');

        assertEqual(compare(older, newer) < 0, true, 'older is older');
        assertEqual(compare(newer, older) > 0, true, 'newer is newer');
        assertEqual(compare(newer, mustParse('1.0.0')), 0, 'equal');
        assertEqual(compare(mustParse('1.1.0'), mustParse('1.0.9')) > 0, true, 'minor wins');
        assertEqual(compare(mustParse('1.0.1'), mustParse('1.0.0')) > 0, true, 'patch decides');
    });
});

describe('checkVersion', () => {
    it('requires monmux 1.0', () => {
        assertEqual(MINIMUM, '1.0.0');
    });

    it('accepts the minimum itself', () => {
        assertEqual(checkVersion(ok(MINIMUM)), VersionState.OK);
    });

    it('accepts anything above the minimum', () => {
        assertEqual(checkVersion(ok('1.1.0')), VersionState.OK, 'minor');
        assertEqual(checkVersion(ok('2.0.0')), VersionState.OK, 'major');
        assertEqual(checkVersion(ok('1.0.1')), VersionState.OK, 'patch');
        assertEqual(checkVersion(ok('1.0.0-4-gabc123def456')), VersionState.OK, 'git describe');
    });

    it('refuses a parsable version below the minimum', () => {
        assertEqual(checkVersion(ok('0.10.0')), VersionState.TOO_OLD, 'previous release');
        assertEqual(checkVersion(ok('0.10.0-4-gabc123def456')), VersionState.TOO_OLD, 'a build after it');
    });

    it('accepts dev, because a document with schemaVersion 1 is the contract', () => {
        // The client only hands over a document that carries schemaVersion 1,
        // and this is what lets somebody test a local build before the release
        // that carries it exists.
        assertEqual(checkVersion(ok('dev')), VersionState.OK);
    });

    it('reads a document with no schemaVersion as a monmux 0.x', () => {
        // What monmux documents as the way to tell 0.x from 1.0.
        assertEqual(
            checkVersion({kind: 'unsupported-schema', schemaVersion: null, stdout: '{"version": "v0.10.0"}'}),
            VersionState.TOO_OLD);
    });

    it('reads another schemaVersion as a contract newer than this extension, not an older monmux', () => {
        assertEqual(
            checkVersion({kind: 'unsupported-schema', schemaVersion: 2, stdout: '{"schemaVersion": 2}'}),
            VersionState.UNSUPPORTED_SCHEMA);
    });

    it('reads an unknown flag as a monmux too old to have the flag', () => {
        // What v0.5.0 does: exit 1, empty stdout, cobra's message on stderr.
        assertEqual(
            checkVersion({kind: 'unsupported-flag', stderr: 'Error: unknown flag: --json'}),
            VersionState.TOO_OLD);
    });

    it('says unknown rather than guessing when monmux failed or rejected the request', () => {
        assertEqual(
            checkVersion({kind: 'failed', exitCode: 1, stderr: 'boom'}),
            VersionState.UNKNOWN,
            'failed');
        assertEqual(
            checkVersion({kind: 'invalid-request', exitCode: 64, stderr: 'Error: unexpected argument'}),
            VersionState.UNKNOWN,
            'rejected');
    });

    it('says unknown when the answer did not follow the contract', () => {
        assertEqual(
            checkVersion({kind: 'protocol', exitCode: 0, stdout: 'not json', stderr: ''}),
            VersionState.UNKNOWN);
    });

    it('says unknown when the document carries no version at all', () => {
        // The generous rule is for a version that cannot be parsed. A field
        // that is absent was never a version to be generous about.
        assertEqual(checkVersion({kind: 'ok', doc: {}}), VersionState.UNKNOWN, 'missing');
        assertEqual(checkVersion(ok('   ')), VersionState.UNKNOWN, 'blank');
    });

    it('says unknown for a result it does not recognise', () => {
        assertEqual(checkVersion({kind: 'something-new'}), VersionState.UNKNOWN, 'new kind');
        assertEqual(checkVersion(/** @type {any} */ (null)), VersionState.UNKNOWN, 'nothing');
    });
});
