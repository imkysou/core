import axios from 'axios';

class Auth {
    _MSAuthenticate = 'https://login.live.com/oauth20_token.srf';
    _XBoxAuthenticate = 'https://user.auth.xboxlive.com/user/authenticate';
    _XSTSAuthenticate = 'https://xsts.auth.xboxlive.com/xsts/authorize';
    _MinecraftAuthenticate = 'https://api.minecraftservices.com/authentication/login_with_xbox';

    /**
     * 获取微软访问令牌
     * @param {string} MSCode 微软登录时获取到的Code
     */
    MSAccessInfo(MSCode) {
        try {
            const body = {
                client_id: '00000000402b5328', // Minecraft在微软中对应的client_id
                code: MSCode,
                grant_type: 'authorization_code',
                redirect_uri: 'https://login.live.com/oauth20_desktop.srf',
                scope: 'service::user.auth.xboxlive.com::MBI_SSL',
            };
            const search = new URLSearchParams();
            Object.keys(body).forEach((key) => {
                search.append(key, body[key]);
            });
            return axios.post(
                this._MSAuthenticate,
                search,
                { validateStatus: () => { return true; } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 刷新微软访问令牌
     * @param {string} RefreshToken 微软刷新令牌
     */
    RefreshMSAccessInfo(RefreshToken) {
        try {
            const body = {
                client_id: '00000000402b5328',
                refresh_token: RefreshToken,
                grant_type: 'refresh_token',
                redirect_uri: 'https://login.live.com/oauth20_desktop.srf',
                scope: 'service::user.auth.xboxlive.com::MBI_SSL',
            };
            const search = new URLSearchParams();
            Object.keys(body).forEach((key) => {
                search.append(key, body[key]);
            });
            return axios.post(
                this._MSAuthenticate,
                search,
                { validateStatus: () => { return true; } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 获取XBox访问令牌
     * @param {string} MSAccessToken 从MSAccessInfo()中获取到的AccessToken
     */
    XBoxAccessInfo(MSAccessToken) {
        try {
            const body = {
                Properties: {
                    AuthMethod: 'RPS',
                    SiteName: 'user.auth.xboxlive.com',
                    RpsTicket: MSAccessToken,
                },
                RelyingParty: 'http://auth.xboxlive.com',
                TokenType: 'JWT',
            };
            return axios.post(
                this._XBoxAuthenticate,
                JSON.stringify(body),
                { validateStatus: () => { return true; } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 获取XSTS访问令牌
     * @param {string} XBoxAccessToken 从XboxAccessInfo()中获取到的Token
     */
    XSTSAccessInfo(XBoxAccessToken) {
        try {
            const body = {
                Properties: {
                    SandboxId: 'RETAIL',
                    UserTokens: [XBoxAccessToken],
                },
                RelyingParty: 'rp://api.minecraftservices.com/',
                TokenType: 'JWT',
            };
            return axios.post(
                this._XSTSAuthenticate,
                JSON.stringify(body),
                { validateStatus: () => { return true; } },
            );
        } catch {
            return false;
        }
    }

    /**
     * 获取Minecraft访问令牌
     * @param {string} XSTSAccessToken 从XSTSAccessInfo()中获取到的Token
     * @param {string} UserHash 从XSTSAccessInfo中获得的uhs
     */
    MinecraftAccessInfo(XSTSAccessToken, UserHash) {
        try {
            const body = {
                identityToken: `XBL3.0 x=${UserHash};${XSTSAccessToken}`,
            };
            return axios.post(
                this._MinecraftAuthenticate,
                JSON.stringify(body),
                {
                    validateStatus: () => { return true; },
                    headers: { 'Content-Type': 'application/json; charset=utf-8' },
                },
            );
        } catch {
            return false;
        }
    }
}

export default Auth;
