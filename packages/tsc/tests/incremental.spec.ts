import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

let project: string;

beforeEach(() => {
	project = fs.mkdtempSync(path.resolve(__dirname, '../../../test-workspace/incremental-'));
	writeProject('.', { compilerOptions: { noEmit: true, composite: true, types: [] }, include: ['*.vue'] });
});

afterEach(() => {
	fs.rmSync(project, { recursive: true, force: true });
});

test(`keeps the build info of the same vue-tsc and vueCompilerOptions`, () => {
	vueTsc('--incremental');
	markBuildInfo('tsconfig.tsbuildinfo');
	vueTsc('--incremental');
	expect(isBuildInfoMarked('tsconfig.tsbuildinfo')).toBe(true);
});

test(`discards the build info of another vue-tsc or other vueCompilerOptions`, () => {
	vueTsc('--incremental');
	markBuildInfo('tsconfig.tsbuildinfo');
	fs.writeFileSync(path.join(project, 'tsconfig.vue-tsc.tsbuildinfo'), 'outdated');
	vueTsc('--incremental');
	expect(isBuildInfoMarked('tsconfig.tsbuildinfo')).toBe(false);
});

test(`discards build info at --tsBuildInfoFile`, () => {
	vueTsc('--incremental', '--tsBuildInfoFile', 'cache/info');
	markBuildInfo('cache/info');
	fs.writeFileSync(path.join(project, 'cache/info.vue-tsc'), 'outdated');
	vueTsc('--incremental', '--tsBuildInfoFile', 'cache/info');
	expect(isBuildInfoMarked('cache/info')).toBe(false);
});

test(`--build discards the build info of referenced projects`, () => {
	writeProject('.', { files: [], references: [{ path: './app' }] });
	writeProject('app', { compilerOptions: { noEmit: true, composite: true, types: [] }, include: ['*.vue'] });
	vueTsc('--build');
	markBuildInfo('app/tsconfig.tsbuildinfo');
	vueTsc('--build');
	expect(isBuildInfoMarked('app/tsconfig.tsbuildinfo')).toBe(true);

	fs.writeFileSync(path.join(project, 'app/tsconfig.vue-tsc.tsbuildinfo'), 'outdated');
	vueTsc('--build');
	expect(isBuildInfoMarked('app/tsconfig.tsbuildinfo')).toBe(false);
});

function writeProject(dir: string, tsconfig: object) {
	fs.mkdirSync(path.join(project, dir), { recursive: true });
	fs.writeFileSync(path.join(project, dir, 'tsconfig.json'), JSON.stringify(tsconfig));
	fs.writeFileSync(path.join(project, dir, 'main.vue'), '<template><div /></template>\n');
}

function vueTsc(...args: string[]) {
	const { status, stdout } = spawnSync(process.execPath, [path.resolve(__dirname, '../bin/vue-tsc.js'), ...args], {
		cwd: project,
		encoding: 'utf8',
	});
	expect({ status, stdout }).toMatchObject({ status: 0 });
}

/**
 * Appends a space, which keeps the build info valid but goes away when it is written again.
 */
function markBuildInfo(fileName: string) {
	fs.appendFileSync(path.join(project, fileName), ' ');
}

function isBuildInfoMarked(fileName: string) {
	return fs.readFileSync(path.join(project, fileName), 'utf8').endsWith(' ');
}
