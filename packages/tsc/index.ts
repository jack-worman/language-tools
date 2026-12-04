import { runTsc } from '@volar/typescript/lib/quickstart/runTsc';
import * as core from '@vue/language-core';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as ts from 'typescript';

const windowsPathRE = /\\/g;
const retryToken = new Error('[Vue] Extensions changed');
const { version } = require('./package.json');

export function run(tscPath?: string) {
	const resolvedTscPath = resolveTscPath(tscPath);
	const runExtensions = new Set(['.vue']);

	discardOutdatedBuildInfo(resolvedTscPath, process.argv.slice(2));

	const main = () =>
		runTsc(
			resolvedTscPath,
			[...runExtensions],
			(ts, options) => {
				const { configFilePath } = options.options;
				const vueOptions = typeof configFilePath === 'string'
					? core.createParsedCommandLine(ts, ts.sys, configFilePath.replace(windowsPathRE, '/')).vueOptions
					: core.createParsedCommandLineByJson(ts, ts.sys, (options.host ?? ts.sys).getCurrentDirectory(), {})
						.vueOptions;
				const allExtensions = core.getAllExtensions(vueOptions);
				if (allExtensions.every(ext => runExtensions.has(ext))) {
					const vueLanguagePlugin = core.createVueLanguagePlugin<string>(
						ts,
						options.options,
						vueOptions,
						id => id,
					);
					return { languagePlugins: [vueLanguagePlugin] };
				}
				else {
					for (const ext of allExtensions) {
						runExtensions.add(ext);
					}
					throw retryToken;
				}
			},
		);

	while (true) {
		try {
			return main();
		}
		catch (err) {
			if (err !== retryToken) {
				throw err;
			}
		}
	}
}

/**
 * TypeScript reuses the results of a .vue file whose source didn't change, even when the code generated
 * from it did. So this deletes the build info of each project last checked by another vue-tsc version or
 * with other vueCompilerOptions, which a file next to the build info records.
 */
function discardOutdatedBuildInfo(tscPath: string, args: string[]) {
	try {
		const ts: typeof import('typescript') = require(path.join(path.dirname(tscPath), 'typescript.js'));
		for (const { options, vueOptions } of getProjects(ts, args)) {
			const buildInfoPath = ts.getTsBuildInfoEmitOutputFilePath(options);
			if (!buildInfoPath) {
				continue;
			}
			const stampPath = path.resolve(buildInfoPath.replace(/(\.tsbuildinfo)?$/, '.vue-tsc$1'));
			const stamp = `${version}:${hashVueOptions(vueOptions, options)}`;
			if (readFileOrUndefined(stampPath) !== stamp) {
				fs.rmSync(path.resolve(buildInfoPath), { force: true });
				fs.mkdirSync(path.dirname(stampPath), { recursive: true });
				fs.writeFileSync(stampPath, stamp);
			}
		}
	}
	catch {}
}

/**
 * Finds the projects tsc checks for these arguments, as tsc itself does.
 */
function getProjects(ts: typeof import('typescript'), args: string[]) {
	const projects: { options: ts.CompilerOptions; vueOptions: core.VueCompilerOptions }[] = [];
	if (/^--?(?:b|build)$/i.test(args[0] ?? '')) {
		const { buildOptions, projects: projectPaths } = ts.parseBuildCommand(args);
		const configPaths = new Set(
			projectPaths.map(project =>
				ts.resolveProjectReferencePath({ path: path.resolve(project).replace(windowsPathRE, '/') })
			),
		);
		for (const configPath of configPaths) {
			const parsed = core.createParsedCommandLine(ts, ts.sys, configPath);
			// tsc -b also writes build info for projects that aren't incremental.
			projects.push({
				options: { ...parsed.options, ...buildOptions, tscBuild: true },
				vueOptions: parsed.vueOptions,
			});
			for (const reference of parsed.projectReferences ?? []) {
				configPaths.add(ts.resolveProjectReferencePath(reference));
			}
		}
	}
	else {
		const commandLine = ts.parseCommandLine(args);
		let configPath: string | undefined;
		if (typeof commandLine.options.project === 'string') {
			configPath = path.resolve(commandLine.options.project);
			if (ts.sys.directoryExists(configPath)) {
				configPath = path.join(configPath, 'tsconfig.json');
			}
		}
		else if (!commandLine.fileNames.length) {
			configPath = ts.findConfigFile(ts.sys.getCurrentDirectory(), ts.sys.fileExists);
		}
		if (configPath) {
			const parsed = core.createParsedCommandLine(ts, ts.sys, configPath.replace(windowsPathRE, '/'));
			projects.push({ options: { ...parsed.options, ...commandLine.options }, vueOptions: parsed.vueOptions });
		}
		else {
			const { vueOptions } = core.createParsedCommandLineByJson(ts, ts.sys, ts.sys.getCurrentDirectory(), {});
			projects.push({ options: commandLine.options, vueOptions });
		}
	}
	return projects;
}

/**
 * Leaves out the absolute paths in the options, so that the hash is the same in another checkout.
 */
function hashVueOptions(vueOptions: core.VueCompilerOptions, options: ts.CompilerOptions) {
	const { configFilePath } = options;
	const rootDir = typeof configFilePath === 'string' ? path.dirname(configFilePath) : process.cwd();
	const json = JSON.stringify({
		...vueOptions,
		typesRoot: path.isAbsolute(vueOptions.typesRoot)
			? path.relative(rootDir, vueOptions.typesRoot)
			: vueOptions.typesRoot,
		plugins: vueOptions.plugins.map(plugin => (plugin as any).__moduleConfig),
	});
	return createHash('sha256').update(json).digest('hex').slice(0, 16);
}

function readFileOrUndefined(fileName: string) {
	try {
		return fs.readFileSync(fileName, 'utf8');
	}
	catch {}
}

function resolveTscPath(tscPath = require.resolve('typescript/lib/tsc')) {
	try {
		const { name } = require(path.join(tscPath, '..', '..', 'package.json'));
		if (name === '@typescript/typescript6') {
			// `typescript` may be aliased to `@typescript/typescript6`,
			// which keeps tsc in its full TypeScript 6 dependency (`@typescript/old`)
			return require.resolve('@typescript/old/lib/tsc', { paths: [path.dirname(tscPath)] });
		}
	}
	catch {}
	return tscPath;
}
