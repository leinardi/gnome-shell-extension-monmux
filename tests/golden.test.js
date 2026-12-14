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

/*
 * The client, the model and the serial reader driven over monmux's own golden
 * documents: every `--json` document monmux 1.0 prints, copied byte for byte
 * from monmux's tests/testdata/json (see fixtures/golden/README.md). Nothing
 * here spawns anything: each document is handed to the client by a runner that
 * answers with it, at the exit code monmux pairs it with.
 */

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {WriteStatus, outcomeForExitCode, promisesNoWrite} from '../src/lib/exitCode.js';
import {buildModel} from '../src/lib/model.js';
import {Monmux, ResultKind, SCHEMA_VERSION} from '../src/lib/monmux.js';
import {Reasons} from '../src/lib/reasons.js';
import {readSerials} from '../src/lib/serials.js';
import {troubleshooting} from '../src/lib/links.js';
import {VersionState, checkVersion} from '../src/lib/version.js';
import {assertDeepEqual, assertEqual, describe, fail, it} from './harness.js';

const GOLDEN = GLib.build_filenamev([
    Gio.File.new_for_uri(import.meta.url).get_parent()?.get_path() ?? '.',
    'fixtures',
    'golden',
]);

/**
 * Every golden, with the command line that printed it and its exit code, as
 * monmux's tests/testdata/json/README.md lists them. Written out rather than
 * read from the files, so that a golden added or dropped upstream and copied
 * here shows up as a failure until this table says what it is.
 *
 * @type {readonly [string, string, number][]}
 */
const TABLE = Object.freeze([
    ['switch-sent.json', 'switch usb-c --json', 0],
    ['switch-sent-assumed-caveat.json', 'switch hdmi2 --unsafe-model Samsung/G95NC --json (unidentified display)', 0],
    ['switch-dry-run.json', 'switch usb-c --dry-run --json', 0],
    ['switch-dry-run-show-serial.json', 'switch usb-c --dry-run --json --show-serial', 0],
    ['switch-dry-run-private-handle.json', 'switch usb-c --dry-run --json (macOS-shaped display)', 0],
    ['switch-dry-run-private-handle-show-serial.json', 'the same with --show-serial', 0],
    ['switch-refused-ambiguous-catalog.json', 'switch ... --json', 2],
    ['switch-refused-backend-not-ready.json', 'switch ... --json', 2],
    ['switch-refused-backend-unavailable.json', 'switch ... --json', 2],
    ['switch-refused-display-not-writable.json', 'switch ... --json', 2],
    ['switch-refused-enumeration-failed.json', 'switch ... --json', 2],
    ['switch-refused-identity-changed.json', 'switch ... --json', 2],
    ['switch-refused-input-not-enabled.json', 'switch ... --json', 2],
    ['switch-refused-invalid-operation.json', 'switch ... --json', 2],
    ['switch-refused-multiple-candidates.json', 'switch ... --json', 2],
    ['switch-refused-no-displays.json', 'switch ... --json', 2],
    ['switch-refused-serial-mismatch.json', 'switch ... --json', 2],
    ['switch-refused-target-not-ready.json', 'switch ... --json', 2],
    ['switch-refused-unknown-monitor.json', 'switch ... --json', 2],
    ['switch-refused-unsupported-mode.json', 'switch ... --json', 2],
    ['switch-refused-multiple-candidates-show-serial.json', 'switch dp --json --show-serial (two monitors)', 2],
    ['switch-failed-execution.json', 'switch usb-c --json (the tool exits 1)', 1],
    ['switch-failed-execution-assumed.json', 'switch hdmi --unsafe-model AOC/Q27P1B --json (the tool exits 1)', 1],
    ['switch-failed-config.json', 'switch usb-c --json (broken configuration file)', 1],
    ['switch-invalid-input.json', 'switch scart --json', 64],
    ['switch-invalid-unsafe-model.json', 'switch hdmi --unsafe-model Q27P1B --json', 64],
    ['switch-usage-missing-input.json', 'switch --json', 64],
    ['switch-usage-extra-argument.json', 'switch usb-c hdmi --json', 64],
    ['switch-usage-unknown-flag.json', 'switch usb-c --json --nonesuch', 64],
    ['switch-usage-carrying-a-serial.json', 'switch usb-c --serial TESTSERIAL01 --json --show-serial --nonesuch', 64],
    ['switch-usage-serial-twice.json', 'switch usb-c --json --serial TESTSERIAL01 --serial=TESTSERIAL01', 64],
    ['switch-usage-show-serial-after-double-dash.json', 'switch --serial TESTSERIAL01 --json -- --show-serial extra', 64],
    ['switch-usage-show-serial-as-a-value.json', 'switch usb-c --unsafe-model --show-serial --json', 64],
    ['info.json', 'info --json (three displays)', 0],
    ['info-show-serial.json', 'info --json --show-serial', 0],
    ['info-problem.json', 'info --json (ddcutil not found)', 2],
    ['info-usage.json', 'info TESTSERIAL01 --json', 64],
    ['catalog-list-filtered.json', 'catalog list Q27P1B --json', 0],
    ['catalog-list-empty.json', 'catalog list nothing-like-a-model --json', 0],
    ['catalog-show.json', 'catalog show LG/38WR85QC-W --json', 0],
    ['catalog-show-unknown.json', 'catalog show 38WR85QC-W --json', 64],
    ['version.json', 'version --json', 0],
]);

/** The pairs monmux documents for `switch --json`: outcome, writeStatus, exit code. */
const SWITCH_PAIRS = Object.freeze([
    ['sent', 'sent', 0],
    ['dry-run', 'none', 0],
    ['refused', 'none', 2],
    ['invalid-request', 'none', 64],
    ['failed', 'unknown', 1],
]);

/**
 * The refusal reasons monmux documents, one golden each.
 */
const REASONS = Object.freeze([
    'backend-unavailable',
    'backend-not-ready',
    'enumeration-failed',
    'no-displays',
    'display-not-writable',
    'unknown-monitor',
    'unsupported-mode',
    'ambiguous-catalog',
    'multiple-candidates',
    'input-not-enabled',
    'serial-mismatch',
    'target-not-ready',
    'identity-changed',
    'invalid-operation',
]);

/**
 * Read one golden as text.
 *
 * @param {string} name The file name under tests/fixtures/golden.
 * @returns {string} Its contents, exactly as monmux printed them.
 */
function golden(name) {
    const [, bytes] = Gio.File.new_for_path(GLib.build_filenamev([GOLDEN, name])).load_contents(null);

    return new TextDecoder().decode(bytes);
}

/**
 * Read one golden as a document.
 *
 * @param {string} name The file name under tests/fixtures/golden.
 * @returns {any} The decoded document.
 */
function document(name) {
    return JSON.parse(golden(name));
}

/**
 * A client whose runner answers once, with a golden at its exit code.
 *
 * @param {string} name The golden.
 * @param {number} exitCode The exit code monmux pairs it with.
 * @returns {Monmux} The client.
 */
function answering(name, exitCode) {
    return new Monmux(() => Promise.resolve({exitCode, stdout: golden(name), stderr: ''}));
}

/**
 * Ask the client what one golden means, through the command that prints it.
 * `catalog show` is not a command the extension runs; its documents go
 * through `catalog list`, the one catalog command it does run, whose error
 * document has the same shape.
 *
 * @param {string} name The golden.
 * @param {number} exitCode Its exit code.
 * @returns {Promise<any>} The result.
 */
function classify(name, exitCode) {
    const monmux = answering(name, exitCode);

    if (name.startsWith('switch-'))
        return monmux.switchInput('dp');

    if (name.startsWith('info-') || name === 'info.json')
        return monmux.info();

    if (name.startsWith('version'))
        return monmux.version();

    return monmux.catalogList();
}

/**
 * The kind a golden must be classified as.
 *
 * @param {string} name The golden.
 * @param {number} exitCode Its exit code.
 * @returns {string} One of {@link ResultKind}.
 */
function expectedKind(name, exitCode) {
    switch (exitCode) {
    case 0:
        return document(name).outcome === 'dry-run' ? ResultKind.DRY_RUN : ResultKind.OK;
    case 1:
        return ResultKind.FAILED;
    case 2:
        return ResultKind.REFUSED;
    case 64:
        return ResultKind.INVALID_REQUEST;
    default:
        return fail(`${name}: exit ${exitCode} is not one monmux documents`);
    }
}

/**
 * Every value in a document, with the path to it.
 *
 * @param {unknown} value A decoded document, or part of one.
 * @param {string} path Where it is.
 * @returns {[string, unknown][]} Each value under it, itself included.
 */
function walk(value, path) {
    if (Array.isArray(value))
        return [[path, value], ...value.flatMap((item, index) => walk(item, `${path}[${index}]`))];

    if (typeof value === 'object' && value !== null)
        return [[path, value], ...Object.entries(value).flatMap(([key, item]) => walk(item, `${path}.${key}`))];

    return [[path, value]];
}

/**
 * A catalog result built from `catalog show`'s one entry, the LG 38WR85QC-W
 * the golden `info` reports.
 *
 * @returns {Promise<any>} A `catalog list` result with that entry alone.
 */
function catalogOfTheShownEntry() {
    const {schemaVersion, ...entry} = document('catalog-show.json');
    const doc = {schemaVersion, models: [entry], count: 1, writeEnabled: 1};

    return new Monmux(() => Promise.resolve({exitCode: 0, stdout: JSON.stringify(doc), stderr: ''})).catalogList();
}

describe('the golden table', () => {
    it('names every golden, and every golden it names exists', () => {
        const enumerator = Gio.File.new_for_path(GOLDEN).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        const files = [];
        for (let info = enumerator.next_file(null); info !== null; info = enumerator.next_file(null)) {
            if (info.get_name().endsWith('.json'))
                files.push(info.get_name());
        }

        assertDeepEqual(TABLE.map(([name]) => name).sort(), files.sort());
    });

    it('has one refusal golden per reason', () => {
        const refused = TABLE
            .map(([name]) => /^switch-refused-(.+)\.json$/.exec(name)?.[1])
            .filter(reason => reason !== undefined && !reason.endsWith('-show-serial'));

        assertDeepEqual(refused.sort(), [...REASONS].sort());
    });
});

describe('every golden', () => {
    it('carries schemaVersion 1', () => {
        for (const [name] of TABLE)
            assertEqual(document(name).schemaVersion, SCHEMA_VERSION, name);
    });

    it('omits what is absent rather than writing null, 0 or an empty string for it', () => {
        for (const [name] of TABLE) {
            for (const [path, value] of walk(document(name), name)) {
                if (value === null || value === '')
                    fail(`${path} is ${JSON.stringify(value)}`);
            }
        }
    });

    it('marks a withheld serial as redacted and never sends a sentinel for it', () => {
        for (const [name] of TABLE) {
            for (const [path, value] of walk(document(name), name)) {
                if (typeof value !== 'object' || value === null || !('productCode' in value))
                    continue;

                const identity = /** @type {any} */ (value);
                const serials = 'serialNumber' in identity || 'serialString' in identity;
                if (identity.redacted === true && serials)
                    fail(`${path} is redacted and still carries a serial`);

                if ('redacted' in identity && identity.redacted !== true)
                    fail(`${path} carries redacted: ${identity.redacted}`);

                if (identity.serialNumber === 0 || identity.serialString === '')
                    fail(`${path} carries a 0.x sentinel`);
            }
        }
    });

    it('is classified as its exit code and its document say', async () => {
        // `catalog show` succeeding is not a document the extension reads: the
        // entry it prints is checked below, as the catalog the menu joins with.
        const read = TABLE.filter(([name]) => name !== 'catalog-show.json');

        await Promise.all(read.map(async ([name, command, exitCode]) => {
            const result = await classify(name, exitCode);

            assertEqual(result?.kind, expectedKind(name, exitCode), `${name} (${command})`);
        }));
    });

    it('pairs outcome and writeStatus with its exit code as the contract does', () => {
        for (const [name, , exitCode] of TABLE.filter(([file]) => file.startsWith('switch-'))) {
            const doc = document(name);
            const pair = SWITCH_PAIRS.find(([outcome]) => outcome === doc.outcome);

            assertDeepEqual(pair, [doc.outcome, doc.writeStatus, exitCode], name);

            // exitCode.js promises no write exactly where the document does,
            // except at exit 0, where only the document tells a dry run apart.
            if (exitCode !== 0)
                assertEqual(promisesNoWrite(outcomeForExitCode(exitCode)), doc.writeStatus === WriteStatus.NONE, name);
        }
    });
});

describe('switch goldens', () => {
    it('keep the decision of a send and of a dry run', async () => {
        const sends = TABLE.filter(([name, , exitCode]) => name.startsWith('switch-') && exitCode === 0);

        await Promise.all(sends.map(async ([name]) => {
            const result = await classify(name, 0);

            assertEqual(typeof result?.doc?.display?.label, 'string', `${name}: display`);
            assertEqual(typeof result?.doc?.inputLabel, 'string', `${name}: input label`);
            assertEqual(typeof result?.doc?.command, 'string', `${name}: command`);
        }));
    });

    it('keep the reason of every refusal, and each reason has a sentence and a page', async () => {
        const reasons = new Reasons(message => message);

        await Promise.all(REASONS.map(async reason => {
            const result = await classify(`switch-refused-${reason}.json`, 2);

            assertEqual(result?.doc?.refusal?.reason, reason, reason);
            assertEqual(Array.isArray(result?.doc?.refusal?.detected), true, `${reason}: detected`);

            const described = reasons.describe(reason);
            if (described.text === reason)
                fail(`${reason} has no sentence`);

            assertEqual(described.link, troubleshooting(reason), `${reason}: link`);
        }));
    });

    it('carry the error of a failure and of a rejected request as an object', async () => {
        const errors = TABLE.filter(([name, , exitCode]) => name.startsWith('switch-') && (exitCode === 1 || exitCode === 64));

        await Promise.all(errors.map(async ([name, , exitCode]) => {
            const result = await classify(name, exitCode);

            assertEqual(typeof result?.doc?.error?.kind, 'string', `${name}: kind`);
            assertEqual(typeof result?.doc?.error?.message, 'string', `${name}: message`);
        }));
    });

    it('never echo the serial a rejected command line carried', () => {
        for (const [name] of TABLE.filter(([file]) => file.startsWith('switch-usage-')))
            assertEqual(golden(name).includes('TESTSERIAL01'), false, name);
    });

    it('show the serials of a refusal only when they were asked for', () => {
        const redacted = document('switch-refused-multiple-candidates.json').refusal.detected;
        const shown = document('switch-refused-multiple-candidates-show-serial.json').refusal.detected;

        assertEqual(redacted.every((/** @type {any} */ identity) => identity.redacted === true && !('serialString' in identity)), true, 'redacted');
        assertEqual(shown.every((/** @type {any} */ identity) => !('redacted' in identity) && identity.serialString === 'TESTSERIAL01'), true, 'shown');
    });
});

describe('info goldens', () => {
    it('build the menu of three displays, joined with the catalog', async () => {
        const model = buildModel({
            version: await answering('version.json', 0).version(),
            info: await answering('info.json', 0).info(),
            catalog: await catalogOfTheShownEntry(),
        });

        assertEqual(model.monmux, 'ok', 'usable');
        assertEqual(model.version, '1.2.3', 'v-less version');
        assertDeepEqual(model.problems, [], 'problems');
        assertDeepEqual(model.checks, [{name: 'card1-HDMI-A-1', detail: 'no-ddc-channel'}], 'failing checks');
        assertDeepEqual(
            model.displays.map(display => [display.label, display.model, display.reasonCode, display.needsSerial]),
            [
                ['card1-DP-1', 'LG 38WR85QC-W', null, true],
                ['display 1', 'LG 38WR85QC-W', null, true],
                ['card1-HDMI-A-1', null, 'no-ddc-channel', false],
            ],
            'displays');
        assertDeepEqual(
            model.displays[0].inputs.map(input => [input.name, input.label, input.state]),
            [
                ['dp', 'DisplayPort', 'enabled'],
                ['hdmi1', 'HDMI 1', 'enabled'],
                ['hdmi2', 'HDMI 2', 'enabled'],
                ['usb-c', 'USB-C', 'enabled'],
            ],
            'inputs');
    });

    it('report what kept the report from being complete, beside the report', async () => {
        const model = buildModel({
            version: await answering('version.json', 0).version(),
            info: await answering('info-problem.json', 2).info(),
            catalog: await catalogOfTheShownEntry(),
        });

        assertDeepEqual(model.problems, [{
            reasonCode: 'report-refused',
            detail: 'The backend tool is not usable.\nddcutil was not found on PATH',
        }]);
        assertEqual(model.displays.length, 1, 'the report is still read');
    });

    it('report a rejected command line as a failure to read, in monmux\'s words', async () => {
        const model = buildModel({
            version: await answering('version.json', 0).version(),
            info: await answering('info-usage.json', 64).info(),
            catalog: await answering('catalog-show-unknown.json', 64).catalogList(),
        });

        assertDeepEqual(model.problems, [
            {reasonCode: 'report-failed', detail: 'unexpected argument'},
            {reasonCode: 'catalog-failed', detail: document('catalog-show-unknown.json').error.message},
        ]);
        assertDeepEqual(model.displays, [], 'no displays');
    });

    it('give a click its serials only from the show-serial report', async () => {
        const version = await answering('version.json', 0).version();
        const catalog = await catalogOfTheShownEntry();
        const {displays} = buildModel({version, info: await answering('info.json', 0).info(), catalog});

        const shown = readSerials(/** @type {any} */ (await answering('info-show-serial.json', 0).info()), displays);
        assertDeepEqual([...shown.byLabel.entries()], [['card1-DP-1', 'TESTSERIAL01'], ['display 1', 'TESTSERIAL01']], 'show-serial');

        const redacted = readSerials(/** @type {any} */ (await answering('info.json', 0).info()), displays);
        assertEqual(redacted.byLabel.size, 0, 'a redacted report pins nothing');
    });
});

describe('version and catalog goldens', () => {
    it('accept the version monmux 1.0 reports, without a v', async () => {
        const result = await answering('version.json', 0).version();

        assertEqual(result?.doc?.version, '1.2.3');
        assertEqual(checkVersion(result), VersionState.OK);
    });

    it('read an empty catalog list as an empty array, not a missing one', async () => {
        const result = await answering('catalog-list-empty.json', 0).catalogList();

        assertDeepEqual(result?.doc?.models, []);
    });
});
