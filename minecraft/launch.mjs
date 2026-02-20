import os from 'node:os';

class Launch {
    constructor(rootDir, jsonFile, isolation) {
        this._rootDir = rootDir;
        this._jsonFile = jsonFile;
        this._json = JSON.parse(jsonFile);
        this._isolation = isolation;
        this._gameDirectory = this._isolation ? rootDir : `${rootDir}\\versions\\${this._json.id}`;
    }

    _getGameArguments() {
        if (typeof this._json.minecraftArguments === 'string') {
            return this._processLegacyGameArguments();
        }

        return this._processModernGameArguments();
    }

    _processLegacyGameArguments() {
        const argsResults = {};
        const results = [];
        const args = this._json.minecraftArguments.split(' ');

        for (let i = 0; i < args.length; i++) {
            if (!args[i].startsWith('--'))
                continue;

            if (typeof argsResults[args[i]] === 'undefined') {
                if (args[i + 1] && !args[i + 1].startsWith('--')) {
                    argsResults[args[i]] = args[i + 1];
                } else {
                    argsResults[args[i]] = null;
                }
            } else if (argsResults[args[i]] !== null) {
                if (args[i] === '--tweakClass') {
                    const bak = argsResults[args[i]];
                    argsResults[args[i]] = 'net.minecraftforge.fml.common.launcher.FMLTweaker';
                    argsResults[`${args[i]} ${bak}`] = null;
                } else if (args[i + 1] && !args[i + 1].startsWith('--')) {
                    argsResults[args[i]] = args[i + 1];
                }
            }
        }

        Object.entries(argsResults).forEach(([key, value]) => {
            results.push(key);
            if (value !== null)
                results.push(value);
        });

        return results.join(' ');
    }

    _processModernGameArguments() {
        const args = [];
        for (const arg of this._json.arguments.game) {
            if (typeof arg === 'string') {
                args.push(arg);
            }
        }
        return args.join(' ');
    }

    _addQuota(v) {
        if (!v.includes(' '))
            return v;

        const [key, ...valueParts] = v.split('=');
        const value = valueParts.join('=');
        return `${key}="${value}"`;
    }

    _getLatestVersion(v1, v2) {
        const parts1 = v1.split('.').map(Number);
        const parts2 = v2.split('.').map(Number);

        for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
            const num1 = parts1[i] || 0;
            const num2 = parts2[i] || 0;
            if (num1 < num2)
                return v1;
            if (num1 > num2)
                return v2;
        }
        return v1;
    }

    _getJVMArguments() {
        if (!this._json.arguments) {
            return '${d.java.library} -cp ${classpath}';
        }

        const args = [];
        for (const item of this._json.arguments.jvm) {
            if (typeof item === 'string') {
                if (item.startsWith('-DFabricMcEmu')) {
                    args.push(this._addQuota(item.replace(/\s+/g, '')));
                } else {
                    args.push(item);
                }
                continue;
            }

            const rule = item.rules?.[0];
            if (!rule || rule.action !== 'allow')
                continue;

            const osRule = rule.os;
            if (osRule?.name && osRule.name !== 'windows')
                continue;

            if (osRule?.version?.startsWith('^')) {
                const minVersion = Number.parseInt(osRule.version.split('^')[1].split('\\')[0]);
                const currentVersion = Number.parseInt(os.release().split('.')[0]);
                if (currentVersion < minVersion)
                    continue;
            }

            const values = Array.isArray(item.value) ? item.value : [item.value];
            values.forEach(v => args.push(this._addQuota(v)));
        }

        return args.join(' ');
    }

    _processLibraryRules(library) {
        const [packageName, name, version, native] = library.name.split(':');

        for (const rule of library.rules) {
            if (rule.action === 'allow' && rule.os?.name === 'windows') {
                return { packageName, name, version, native };
            }
            if (rule.action === 'disallow' && rule.os?.name !== 'windows') {
                return { packageName, name, version, native };
            }
        }
        return null;
    }

    _getCPLibrary() {
        const libraries = [];
        const latestLibraries = {};
        let isOptifineWithForge = false;
        let optifineWithForgeConfig = [];

        for (const lib of this._json.libraries) {
            if (lib.rules) {
                const result = this._processLibraryRules(lib);
                if (result)
                    libraries.push(result);
                continue;
            }

            if (lib.downloads?.artifact || lib.name) {
                if (lib.name.includes('optifine:OptiFine') && this._jsonFile.includes('forge')) {
                    isOptifineWithForge = true;
                    optifineWithForgeConfig = lib.name.split(':');
                } else if (!lib.natives) {
                    const [packageName, name, version, native] = lib.name.split(':');
                    libraries.push({ packageName, name, version, native });
                }
            }
        }

        // 去重并保留最新版本
        libraries.forEach((lib) => {
            const key = lib.native
                ? `${lib.packageName}-${lib.name}-${lib.native}`
                : `${lib.packageName}-${lib.name}`;

            if (!latestLibraries[key]) {
                latestLibraries[key] = [lib.name, lib.packageName, lib.version, lib.native];
            } else if (!lib.native) {
                latestLibraries[key][2] = this._getLatestVersion(latestLibraries[key][2], lib.version);
            }
        });

        const paths = Object.values(latestLibraries).map(([name, packageName, version, native]) => {
            const fileName = native
                ? `${name}-${version}-${native}.jar`
                : `${name}-${version}.jar`;
            return `${this._rootDir}\\libraries\\${packageName.split('.').join('\\')}\\${name}\\${version}\\${fileName}`;
        });

        if (isOptifineWithForge) {
            const [pkg, name, version] = optifineWithForgeConfig;
            paths.push(`${this._rootDir}\\libraries\\${pkg.split('.').join('\\')}\\${name}\\${version}\\${name}-${version}.jar`);
        }

        paths.push(`${this._rootDir}\\versions\\${this._json.id}\\${this._json.id}.jar`);
        return paths.join(';');
    }

    _replaceGameArguments(userName, uuid, accessToken, userType, versionType, launcherName, launcherVersion) {
        const replacements = {
            '${auth_player_name}': userName,
            '${version_name}': this._json.id,
            '${game_directory}': `"${this._gameDirectory}"`,
            '${assets_root}': `"${this._rootDir}\\assets"`,
            '${assets_index_name}': this._json.assets,
            '${auth_uuid}': uuid,
            '${auth_xuid}': 'none',
            '${auth_access_token}': accessToken,
            '${user_type}': userType,
            '${version_type}': versionType,
            '${natives_directory}': `"${this._rootDir}\\versions\\${this._json.id}\\${this._json.id}-natives"`,
            '${d.java.library}': `-Djava.library.path="${this._rootDir}\\versions\\${this._json.id}\\${this._json.id}-natives"`,
            '${launcher_name}': launcherName,
            '${launcher_version}': launcherVersion,
            '${classpath}': `"${this._getCPLibrary()}"`,
            '${library_directory}': `"${this._rootDir}\\libraries"`,
            '${classpath_separator}': ';',
            '${user_properties}': '{}',
        };

        let args = `${this._getJVMArguments()} ${this._json.mainClass} ${this._getGameArguments()}`;

        for (const [key, value] of Object.entries(replacements)) {
            args = args.split(key).join(value);
        }

        return args;
    }
}

export default Launch;
