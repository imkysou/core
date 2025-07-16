import { Buffer } from 'node:buffer';
import axios from 'axios';
import FormData from 'form-data';

class Minecraft {
    _EntitlementsOwned = 'https://api.minecraftservices.com/entitlements/mcstore';
    _MinecraftProfile = 'https://api.minecraftservices.com/minecraft/profile';
    _PlayerAttributes = 'https://api.minecraftservices.com/player/attributes';
    _ProfileNameChange = 'https://api.minecraftservices.com/profile/namechange';
    _MinecraftProfileSkins = 'https://api.minecraftservices.com/minecraft/profile/skins';
    _MinecraftProfileCapesActive = 'https://api.minecraftservices.com/minecraft/profile/capes/active';

    /**
     * @param {string} MCAccessKey Minecraft访问令牌
     */
    constructor(MCAccessKey) {
        this._MCAccessKey = MCAccessKey;
        this._Authorization = `Bearer ${MCAccessKey}`;
    }

    /**
     * 检查账户是否拥有Minecraft
     */
    isMinecraftOwned() {
        return new Promise((resolve, reject) => {
            try {
                axios.get(
                    this._EntitlementsOwned,
                    { headers: { Authorization: this._Authorization } },
                ).then((res) => {
                    if (res.status === 401 || res.statusText === 'Unauthorized') {
                        reject(new Error('Unauthorized'));
                    } else {
                        resolve(true);
                    }
                }).catch(() => {
                    reject(new Error('Request Failed'));
                });
            } catch (err) {
                reject(err);
            }
        });
    }

    /**
     * 获取Minecraft配置信息
     */
    getMinecraftProfile() {
        try {
            return axios.get(
                this._MinecraftProfile,
                { headers: { Authorization: this._Authorization } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 获取玩家属性
     */
    getPlayerAttributes() {
        try {
            return axios.get(
                this._PlayerAttributes,
                { headers: { Authorization: this._Authorization } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 获取玩家名称信息
     */
    getProfileNamechange() {
        try {
            return axios.get(
                this._ProfileNameChange,
                { headers: { Authorization: this._Authorization } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 上传皮肤
     * @param {string} imageBase64 皮肤图片解析后的base64
     * @param {string} variant Steve模型（classic）和Alex模型（slim）
     */
    uploadSkin(imageBase64, variant) {
        try {
            const image = Buffer.from(imageBase64, 'base64');
            const search = new FormData();
            search.append('variant', variant);
            search.append('file', image, {
                filename: 'skin.png',
            });
            return axios.post(
                this._MinecraftProfileSkins,
                search,
                { headers: { Authorization: this._Authorization } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 隐藏披风
     */
    hideCape() {
        try {
            return axios.delete(
                this._MinecraftProfileCapesActive,
                { headers: { Authorization: this._Authorization } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 显示披风
     * @param {string} capeId 披风UUID
     */
    showCape(capeId) {
        try {
            return axios.put(
                this._MinecraftProfileCapesActive,
                JSON.stringify({ capeId }),
                {
                    headers: {
                        'Authorization': this._Authorization,
                        'Content-Type': 'application/json',
                    },
                },
            );
        } catch {
            return false;
        }
    }
}

export default Minecraft;
