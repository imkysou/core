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
        if (typeof this._json.minecraftArguments == 'string') { // 处理 1.12.2 以下版本
            // 部分情况下，安装forge后在MinecraftArguments中会出现重复已填充项，按照已填充过的项为准
            const argsResults = {};
            const results = [];
            // 在部分版本中，按照默认顺序optifine.OptiFineForgeTweaker在FMLTweaker之前，需要调换顺序才能正常启动
            // 定义hasOptiFineForgeTweaker
            const args = this._json.minecraftArguments.split(' ');
            for (let i = 0; i < args.length; i++) {
                if (args[i].startsWith('--')) {
                    if (typeof argsResults[args[i]] === 'undefined') {
                        if (typeof args[i + 1] !== 'undefined' && !args[i + 1].startsWith('--')) {
                            argsResults[args[i]] = args[i + 1];
                        } else {
                            argsResults[args[i]] = null;
                        }
                    } else if (argsResults[args[i]] !== null && args[i] !== '--tweakClass') { // 部分情况下tweakClass有两个
                        if (typeof args[i + 1] !== 'undefined' && !args[i + 1].startsWith('--')) {
                            argsResults[args[i]] = args[i + 1];
                        }
                    } else if (argsResults[args[i]] !== null && args[i] === '--tweakClass') {
                        // 让原本那个tweakClass变成net.minecraftforge.fml.common.launcher.FMLTweaker
                        const bak = argsResults[args[i]];
                        argsResults[args[i]] = 'net.minecraftforge.fml.common.launcher.FMLTweaker';
                        // 再新建一个值为null
                        argsResults[`${args[i]} ${bak}`] = null;
                    }
                }
            }
            Object.keys(argsResults).forEach((key) => {
                results.push(key);
                if (argsResults[key] !== null)
                    results.push(argsResults[key]);
            });
            return results.join(' ');
        }
        const args = [];
        for (let i = 0; i < this._json.arguments.game.length; i++) {
            if (typeof this._json.arguments.game[i] === 'string') {
                args.push(this._json.arguments.game[i]);
            }
            // 不处理object，只手动写--width和--height参数
        }
        return args.join(' ');
    }

    _addQuota(v) {
        if (v.includes(' ')) {
            const key = v.split('=')[0];
            const value = `"${v.split('=')[1]}"`;
            return `${key}=${value}`;
        } else {
            return v;
        }
    }

    _getLatestVersion(v1, v2) {
        const _v1 = v1.split('.');
        const _v2 = v2.split('.');
        for (let i = 0; i < _v1.length; i++) {
            if (_v1[i] < _v2[i]) {
                return v1;
            }
            if (_v1[i] > _v2[i]) {
                return v2;
            }
            if (_v1[i] === _v2[i] && i === _v1.length - 1) {
                return v1;
            }
        }
    }

    _getJVMArguments() {
        if (typeof this._json.arguments == 'undefined') { // 处理 1.12.2 以下版本
            return '${d.java.library} -cp ${classpath}';
        }
        const args = [];
        for (let i = 0; i < this._json.arguments.jvm.length; i++) {
            if (typeof this._json.arguments.jvm[i] !== 'string') {
                if (this._json.arguments.jvm[i].rules[0].action === 'allow') {
                    if (typeof this._json.arguments.jvm[i].rules[0].os !== 'undefined') {
                        if (typeof this._json.arguments.jvm[i].rules[0].os.name !== 'undefined') {
                            if (this._json.arguments.jvm[i].rules[0].os.name === 'windows') {
                                if (typeof this._json.arguments.jvm[i].rules[0].os.version === 'string') {
                                    if (this._json.arguments.jvm[i].rules[0].os.version.startsWith('^')) {
                                        if (Number(os.release().split('.')[0]) >= Number(this._json.arguments.jvm[i].rules[0].os.version.split('^')[1].split('\\')[0])) {
                                            if (typeof this._json.arguments.jvm[i].value === 'object') { // 部分情况下是一个数组
                                                this._json.arguments.jvm[i].value.forEach((v) => {
                                                    args.push(this._addQuota(v));
                                                });
                                            } else {
                                                args.push(this._addQuota(this._json.arguments.jvm[i].value));
                                            }
                                        }
                                    }
                                } else {
                                    args.push(this._addQuota(this._json.arguments.jvm[i].value));
                                }
                            }
                        }
                    }
                }
            } else {
                // 部分情况下，fabric会在json中写出"-DFabricMcEmu= net.minecraft.client.main.Main "
                // 为防止java将其看作主类故去掉空格
                if (this._json.arguments.jvm[i].startsWith('-DFabricMcEmu')) {
                    args.push(this._addQuota(this._json.arguments.jvm[i].split(' ').join('')));
                } else {
                    args.push(this._json.arguments.jvm[i]);
                }
            }
        }
        return args.join(' ');
    }

    _getCPLibrary() {
        const libraries = [];
        const latestLibraries = {};
        // 部分情况下，当optifine非mod形式与forge并存时，按照清单文件读取classpath会出现问题
        // 定义isOptifineWithForge，当存在optifine项时，将optfine项移到mc项前方
        let isOptifineWithForge = false;
        let optifineWithForgeConfig = [];
        const paths = [];
        for (let i = 0; i < this._json.libraries.length; i++) {
            if (typeof this._json.libraries[i].rules !== 'undefined') {
                if (typeof this._json.libraries[i].natives === 'undefined' && typeof this._json.libraries[i].downloads.classifiers === 'undefined') { // 都不存在或者都为object才能进行下一步
                    for (let z = 0; z < this._json.libraries[i].rules.length; z++) {
                        // 低版本会出现一个无os的allow和一个有os的disallow
                        if (typeof this._json.libraries[i].rules[z].os === 'object') {
                            if (this._json.libraries[i].rules[z].action === 'allow') {
                                if (this._json.libraries[i].rules[z].os.name === 'windows') {
                                    const [packageName, name, version, native] = this._json.libraries[i].name.split(':');
                                    libraries.push({ packageName, name, version, native });
                                }
                            } else if (this._json.libraries[i].rules[z].action === 'disallow') {
                                if (this._json.libraries[i].rules[z].os.name !== 'windows') {
                                    const [packageName, name, version, native] = this._json.libraries[i].name.split(':');
                                    libraries.push({ packageName, name, version, native });
                                }
                            }
                        }
                    }
                }
            } else if (typeof this._json.libraries[i].downloads !== 'undefined' && typeof this._json.libraries[i].downloads.artifact !== 'undefined') {
                const [packageName, name, version, native] = this._json.libraries[i].name.split(':');
                libraries.push({ packageName, name, version, native });
            } else if (typeof this._json.libraries[i].name !== 'undefined' && typeof this._json.libraries[i].natives === 'undefined') {
                // 检测是否存在optfine项
                if (!this._json.libraries[i].name.includes('optifine:OptiFine') || !this._jsonFile.includes('forge')) {
                    const [packageName, name, version, native] = this._json.libraries[i].name.split(':');
                    libraries.push({ packageName, name, version, native });
                } else {
                    isOptifineWithForge = true;
                    optifineWithForgeConfig = this._json.libraries[i].name.split(':');
                }
            }
        }

        // 当有其它加载器时，会出现依赖项出现多版本，需要进行排除，保留最新版本
        for (let i = 0; i < libraries.length; i++) {
            if (typeof libraries[i].native !== 'undefined' && typeof latestLibraries[`${libraries[i].packageName}-${libraries[i].name}-${libraries[i].native}`] === 'undefined') {
                latestLibraries[`${libraries[i].packageName}-${libraries[i].name}-${libraries[i].native}`] = [libraries[i].name, libraries[i].packageName, libraries[i].version, libraries[i].native];
            } else if (typeof libraries[i].native === 'undefined' && typeof latestLibraries[`${libraries[i].packageName}-${libraries[i].name}`] === 'undefined') {
                latestLibraries[`${libraries[i].packageName}-${libraries[i].name}`] = [libraries[i].name, libraries[i].packageName, libraries[i].version];
            } else {
                latestLibraries[`${libraries[i].packageName}-${libraries[i].name}`][2] = this._getLatestVersion(latestLibraries[`${libraries[i].packageName}-${libraries[i].name}`][2], libraries[i].version);
            }
        }
        Object.keys(latestLibraries).forEach((name) => {
            const [rName, packageName, version, native] = latestLibraries[name];
            let fileName = '';
            if (typeof native !== 'undefined') {
                fileName = `${rName}-${version}-${native}.jar`;
            } else {
                fileName = `${rName}-${version}.jar`;
            }
            paths.push(`${this._rootDir}\\libraries\\${packageName.split('.').join('\\')}\\${rName}\\${version}\\${fileName}`);
        });
        // 如果有isOptifineWithForge，则在此处添加进cp
        if (isOptifineWithForge === true) {
            paths.push(`${this._rootDir}\\libraries\\${optifineWithForgeConfig[0].split('.').join('\\')}\\${optifineWithForgeConfig[1]}\\${optifineWithForgeConfig[2]}\\${optifineWithForgeConfig[1]}-${optifineWithForgeConfig[2]}.jar`);
        }
        paths.push(`${this._rootDir}\\versions\\${this._json.id}\\${this._json.id}.jar`);
        return paths.join(';');
    }

    _replaceGameArguments(userName, uuid, accessToken, userType, versionType, launcherName, launcherVersion) {
        let args = `${this._getJVMArguments()} ${this._json.mainClass} ${this._getGameArguments()}`;
        args = args.split('${auth_player_name}').join(userName);
        args = args.split('${version_name}').join(this._json.id);
        args = args.split('${game_directory}').join(`"${this._gameDirectory}"`);
        args = args.split('${assets_root}').join(`"${this._rootDir}\\assets"`);
        args = args.split('${assets_index_name}').join(`${this._json.assets}`);
        args = args.split('${auth_uuid}').join(uuid);
        args = args.split('${auth_xuid}').join('none');
        args = args.split('${auth_access_token}').join(accessToken);
        args = args.split('${user_type}').join(userType);
        args = args.split('${version_type}').join(versionType);
        args = args.split('${natives_directory}').join(`"${this._rootDir}\\versions\\${this._json.id}\\${this._json.id}-natives"`);
        args = args.split('${d.java.library}').join(`-Djava.library.path="${this._rootDir}\\versions\\${this._json.id}\\${this._json.id}-natives"`);
        args = args.split('${launcher_name}').join(launcherName);
        args = args.split('${launcher_version}').join(launcherVersion);
        args = args.split('${classpath}').join(`"${this._getCPLibrary()}"`);
        args = args.split('${library_directory}').join(`"${this._rootDir}\\libraries"`);
        args = args.split('${classpath_separator}').join(';');
        // 老版本user_properties
        args = args.split('${user_properties}').join('{}');
        return args;
    }
}

export default Launch;
