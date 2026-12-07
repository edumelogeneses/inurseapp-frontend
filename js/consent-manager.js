/**
 * Consent Manager — iNurseApp
 * Gerenciamento de consentimento granular conforme LGPD Art. 11, I
 *
 * Carregado via <script src="js/consent-manager.js"> (script clássico, sem módulos).
 * Requer js/api.js carregado antes (usa API_BASE_URL, que já inclui /api/v1).
 * Disponível globalmente como `ConsentManager` (classe) e `consentManager` (singleton).
 *
 * Uso:
 *   await consentManager.init();
 *
 *   // Verificar antes de usar IA
 *   if (await consentManager.checkConsent('transcricao_ia')) {
 *       // prosseguir com transcrição
 *   }
 */

// API_BASE_URL (api.js) já inclui /api/v1. Fallback caso api.js não esteja carregado.
const CONSENT_API_BASE =
    (typeof API_BASE_URL !== 'undefined' && API_BASE_URL) ||
    ((window.APP_CONFIG?.API_URL || 'https://api.inurseapp.com') + '/api/v1');

class ConsentManager {
    constructor() {
        this.consents = {};
        this.purposes = [];
        this.initialized = false;
        this._perfilLgpdPendente = false; // ← NOVO: flag para 409
    }

    /**
     * Inicializa o manager carregando o estado atual dos consentimentos.
     * Retorna true se inicializou com sucesso, false caso contrário.
     */
    async init() {
        try {
            this._perfilLgpdPendente = false;

            const [purposesRes, statusRes] = await Promise.all([
                this._fetch('/consent/purposes'),
                this._fetch('/consent/status'),
            ]);

            this.purposes = purposesRes;
            this.consents = {};
            for (const c of statusRes.consents) {
                this.consents[c.purpose] = c;
            }
            this.initialized = true;
            return true;
        } catch (err) {
            // ── NOVO: tratar 409 usuario_sem_perfil_lgpd ──
            if (err._status === 409 && err._code === 'usuario_sem_perfil_lgpd') {
                this._perfilLgpdPendente = true;
                console.warn('[ConsentManager] Perfil LGPD pendente:', err.message);
                return false;
            }
            console.error('[ConsentManager] Erro ao inicializar:', err);
            return false;
        }
    }

    /**
     * Verifica se o perfil LGPD está pendente (409).
     */
    get perfilPendente() {
        return this._perfilLgpdPendente;
    }

    /**
     * Verifica se o usuário deu consentimento para uma finalidade.
     * Se não, exibe o modal de consentimento.
     *
     * @param {string} purpose - Ex: 'transcricao_ia', 'estruturacao_soap'
     * @returns {Promise<boolean>} true se consentido
     */
    async checkConsent(purpose) {
        if (!this.initialized) {
            const ok = await this.init();
            if (!ok) return false;
        }

        const consent = this.consents[purpose];
        if (consent?.granted) return true;

        // Exibir modal de consentimento
        const granted = await this.showConsentModal(purpose);
        if (granted) {
            await this.updateConsent(purpose, true);
            return true;
        }
        return false;
    }

    /**
     * Atualiza um consentimento específico via API.
     */
    async updateConsent(purpose, granted) {
        const result = await this._fetch('/consent/update', {
            method: 'POST',
            body: JSON.stringify({ purpose, granted }),
        });
        this.consents[purpose] = result;
        return result;
    }

    /**
     * Atualiza múltiplos consentimentos (onboarding).
     */
    async batchUpdate(consents) {
        const result = await this._fetch('/consent/batch-update', {
            method: 'POST',
            body: JSON.stringify({ consents }),
        });
        for (const c of result.consents) {
            this.consents[c.purpose] = c;
        }
        return result;
    }

    /**
     * Exibe o modal de consentimento para uma finalidade específica.
     * Retorna Promise<boolean> com a decisão do usuário.
     */
    showConsentModal(purpose) {
        return new Promise((resolve) => {
            const details = this.purposes.find(p => p.purpose === purpose);
            if (!details) {
                resolve(false);
                return;
            }

            // Criar modal
            const overlay = document.createElement('div');
            overlay.className = 'consent-overlay';
            overlay.innerHTML = `
                <div class="consent-modal" role="dialog" aria-modal="true"
                     aria-labelledby="consent-title">
                    <div class="consent-header">
                        <div class="consent-icon">🔒</div>
                        <h2 id="consent-title">Consentimento Necessário</h2>
                    </div>

                    <div class="consent-body">
                        <h3>${details.titulo}</h3>
                        <p class="consent-description">${details.descricao}</p>

                        <div class="consent-details">
                            <div class="consent-detail-row">
                                <span class="consent-label">Dados tratados:</span>
                                <span>${details.dados_tratados}</span>
                            </div>
                            <div class="consent-detail-row">
                                <span class="consent-label">Operador:</span>
                                <span>${details.operador}</span>
                            </div>
                            <div class="consent-detail-row">
                                <span class="consent-label">Base legal:</span>
                                <span>${details.base_legal}</span>
                            </div>
                        </div>

                        <div class="consent-notice">
                            <p>Conforme a LGPD (Art. 8º), você pode revogar este
                            consentimento a qualquer momento em
                            <strong>Configurações → Privacidade</strong>,
                            sem prejuízo das funcionalidades manuais da plataforma.</p>
                        </div>
                    </div>

                    <div class="consent-actions">
                        <button class="consent-btn consent-btn-deny" id="consent-deny">
                            Não autorizo
                        </button>
                        <button class="consent-btn consent-btn-grant" id="consent-grant">
                            Autorizo o tratamento
                        </button>
                    </div>
                </div>
            `;

            document.body.appendChild(overlay);

            // Focar no modal para acessibilidade
            const modal = overlay.querySelector('.consent-modal');
            modal.focus();

            // Event listeners
            overlay.querySelector('#consent-grant').addEventListener('click', () => {
                overlay.remove();
                resolve(true);
            });

            overlay.querySelector('#consent-deny').addEventListener('click', () => {
                overlay.remove();
                resolve(false);
            });

            // ESC fecha como "não autorizo"
            const handleEsc = (e) => {
                if (e.key === 'Escape') {
                    document.removeEventListener('keydown', handleEsc);
                    overlay.remove();
                    resolve(false);
                }
            };
            document.addEventListener('keydown', handleEsc);
        });
    }

    /**
     * Exibe a tela completa de gerenciamento de consentimentos
     * (para a seção Configurações → Privacidade).
     */
    async showConsentSettings(containerId) {
        if (!this.initialized) await this.init();

        const container = document.getElementById(containerId);
        if (!container) return;

        // ── NOVO: se perfil LGPD pendente, mostrar aviso ──
        if (this._perfilLgpdPendente) {
            container.innerHTML = `
                <div class="consent-settings">
                    <h2>Privacidade e Consentimentos</h2>
                    <div class="consent-notice" style="border-color: var(--warning, #f59e0b); background: #fef3c7;">
                        <p><strong>⚠️ Perfil de privacidade em configuração</strong></p>
                        <p>Seu perfil LGPD está sendo provisionado automaticamente.
                        Faça logout e login novamente para ativar seus controles de consentimento.</p>
                        <p>Se o problema persistir, entre em contato com o DPO:
                        <a href="mailto:dpo@inurseapp.com">dpo@inurseapp.com</a></p>
                    </div>
                </div>
            `;
            return;
        }

        container.innerHTML = `
            <div class="consent-settings">
                <h2>Privacidade e Consentimentos</h2>
                <p class="consent-settings-intro">
                    Gerencie seus consentimentos para processamento de dados
                    por inteligência artificial. Conforme a LGPD (Art. 18, IX),
                    você pode revogar qualquer consentimento a qualquer momento.
                </p>

                <div class="consent-list" id="consent-toggles">
                    ${this.purposes.map(p => this._renderConsentToggle(p)).join('')}
                </div>

                <div class="consent-footer">
                    <p>DPO: <a href="mailto:dpo@inurseapp.com">dpo@inurseapp.com</a></p>
                    <p>
                        <a href="/privacidade.html">Política de Privacidade completa</a> ·
                        <a href="/termos.html">Termos de Uso</a>
                    </p>
                </div>
            </div>
        `;

        // Bind toggles
        container.querySelectorAll('.consent-toggle-input').forEach(toggle => {
            toggle.addEventListener('change', async (e) => {
                const purpose = e.target.dataset.purpose;
                const granted = e.target.checked;

                try {
                    await this.updateConsent(purpose, granted);
                    this._showToast(
                        granted
                            ? 'Consentimento concedido'
                            : 'Consentimento revogado'
                    );
                } catch (err) {
                    // Reverter toggle em caso de erro
                    e.target.checked = !granted;
                    this._showToast('Erro ao atualizar consentimento', 'error');
                }
            });
        });
    }

    // ── Helpers privados ─────────────────────────────────

    _renderConsentToggle(purpose) {
        const consent = this.consents[purpose.purpose];
        const isGranted = consent?.granted || false;

        return `
            <div class="consent-toggle-card">
                <div class="consent-toggle-info">
                    <h3>${purpose.titulo}</h3>
                    <p>${purpose.descricao}</p>
                    <div class="consent-toggle-meta">
                        <span>Operador: ${purpose.operador}</span>
                        <span>Base legal: ${purpose.base_legal}</span>
                    </div>
                </div>
                <label class="consent-toggle">
                    <input type="checkbox"
                           class="consent-toggle-input"
                           data-purpose="${purpose.purpose}"
                           ${isGranted ? 'checked' : ''}>
                    <span class="consent-toggle-slider"></span>
                </label>
            </div>
        `;
    }

    _showToast(message, type = 'success') {
        // Usar showToast global se disponível (dashboard.js)
        if (typeof showToast === 'function') {
            showToast(message, type);
            return;
        }
        const toast = document.createElement('div');
        toast.className = `consent-toast consent-toast-${type}`;
        toast.textContent = message;
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 3000);
    }

    async _fetch(path, options = {}) {
        const token = localStorage.getItem('access_token');
        const response = await fetch(`${CONSENT_API_BASE}${path}`, {
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
                ...options.headers,
            },
            ...options,
        });

        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            // ── NOVO: propagar status e code para o caller ──
            const err = new Error(
                error.detail?.message || error.detail || `HTTP ${response.status}`
            );
            err._status = response.status;
            err._code = error.detail?.code || null;
            throw err;
        }

        return response.json();
    }
}

// Singleton para uso global
const consentManager = new ConsentManager();

window.ConsentManager = ConsentManager;
window.consentManager = consentManager;
