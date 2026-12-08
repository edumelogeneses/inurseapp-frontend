/**
 * Vault Session — iNurseApp
 * PIN do cofre (vault) de de-identificação, mantido SOMENTE EM MEMÓRIA.
 *
 * Regras (LGPD):
 *  - O PIN vive apenas na variável `pin` abaixo. NUNCA em localStorage,
 *    sessionStorage, cookie, URL ou console.
 *  - Pedido uma vez por sessão (após login) e mantido em memória.
 *  - Limpo: no logout, no refresh/saída da página (pagehide) e após
 *    `idleTimeoutMinutes` de inatividade (padrão 10 min, configurável).
 *
 * Fluxo:
 *  - GET /auth/vault/status → configurado:false → modal de CRIAÇÃO do PIN
 *    (POST /auth/vault/setup, 6 dígitos); configurado:true → modal de DESBLOQUEIO.
 *  - O PIN vai no header X-Vault-Pin a cada chamada que exige o cofre.
 *  - O desbloqueio não é validado à parte: o backend valida o PIN contra o
 *    canary no uso. VAULT_PIN_INVALID / VAULT_PIN_REQUIRED limpam o PIN e
 *    pedem de novo; VAULT_NOT_CONFIGURED abre a criação do PIN.
 *
 * Script clássico (sem módulos). Requer js/api.js (apiRequest, ApiError).
 * Disponível globalmente como `VaultSession`.
 *
 * Uso:
 *   const resp = await VaultSession.run(pin =>
 *       apiRequest('/notes/', 'POST', body, false, { 'X-Vault-Pin': pin }));
 */
const VaultSession = (() => {
    const DEFAULT_IDLE_MINUTES = 10;
    const PIN_REGEX = /^\d{6}$/;
    const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'];

    // ÚNICO lugar onde o PIN existe. Não persistir em lugar nenhum.
    let pin = null;

    let idleMs = DEFAULT_IDLE_MINUTES * 60 * 1000;
    let idleTimer = null;
    let inflight = null;

    // ── Configuração ────────────────────────────────────────────────────

    function setIdleTimeoutMinutes(minutes) {
        const n = Number(minutes);
        if (!Number.isFinite(n) || n <= 0) {
            throw new Error('idleTimeoutMinutes deve ser um número > 0');
        }
        idleMs = n * 60 * 1000;
        if (pin !== null) arm();
    }

    function getIdleTimeoutMinutes() {
        return idleMs / 60000;
    }

    // ── Estado em memória ───────────────────────────────────────────────

    function isUnlocked() {
        return pin !== null;
    }

    function arm() {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = null;
        if (pin === null) return;
        idleTimer = setTimeout(() => {
            clear();
            notify('Cofre bloqueado por inatividade. O PIN será pedido novamente.', 'info');
        }, idleMs);
    }

    function setPin(value) {
        pin = value;
        arm();
    }

    /** Apaga o PIN da memória e cancela o timer de inatividade. */
    function clear() {
        pin = null;
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = null;
    }

    function notify(message, type) {
        if (typeof showToast === 'function') showToast(message, type);
    }

    // Atividade do usuário renova o prazo de inatividade (só com o cofre aberto)
    ACTIVITY_EVENTS.forEach((evt) => {
        window.addEventListener(evt, () => { if (pin !== null) arm(); }, { passive: true, capture: true });
    });
    // Refresh/saída da página (inclui bfcache): nunca deixa o PIN para trás
    window.addEventListener('pagehide', clear);

    // ── Modal ───────────────────────────────────────────────────────────

    /**
     * Abre o modal de PIN.
     * mode: 'unlock' (digitar o PIN) | 'setup' (criar o PIN, com confirmação).
     * Resolve com { pin } | { switchToUnlock: true } | { cancelled: true }.
     */
    function openModal(mode, message) {
        return new Promise((resolve) => {
            const isSetup = mode === 'setup';
            const overlay = document.createElement('div');
            overlay.className = 'consent-overlay vault-overlay';
            overlay.innerHTML = `
                <div class="consent-modal perfil-modal vault-modal" role="dialog" aria-modal="true"
                     aria-labelledby="vault-title" aria-describedby="vault-desc" tabindex="-1">
                    <div class="consent-header">
                        <div class="consent-icon">🔐</div>
                        <h2 id="vault-title">${isSetup ? 'Crie o PIN do cofre' : 'Desbloquear o cofre'}</h2>
                    </div>
                    <form id="vault-form" novalidate>
                        <div class="consent-body">
                            <p class="consent-description" id="vault-desc">
                                ${isSetup
                                    ? 'O PIN protege os dados do paciente (nome, CPF etc.) das suas notas. Ele é pedido uma vez por sessão e fica apenas na memória deste navegador.'
                                    : 'Digite o PIN de 6 dígitos para gerar a nota. Ele fica apenas na memória deste navegador e é apagado ao sair ou após alguns minutos de inatividade.'}
                            </p>
                            <div class="perfil-error-banner" id="vault-error" role="alert" hidden></div>
                            <div class="perfil-field">
                                <label for="vault-pin">${isSetup ? 'Novo PIN (6 dígitos)' : 'PIN (6 dígitos)'}</label>
                                <input type="password" id="vault-pin" class="vault-pin-input"
                                       inputmode="numeric" pattern="[0-9]*" maxlength="6"
                                       autocomplete="off" required>
                            </div>
                            ${isSetup ? `
                            <div class="perfil-field">
                                <label for="vault-pin-confirm">Confirme o PIN</label>
                                <input type="password" id="vault-pin-confirm" class="vault-pin-input"
                                       inputmode="numeric" pattern="[0-9]*" maxlength="6"
                                       autocomplete="off" required>
                            </div>
                            <div class="consent-notice">
                                <p><strong>Guarde este PIN.</strong> Se for perdido, os dados do paciente
                                das notas já geradas não poderão ser recuperados.</p>
                            </div>` : ''}
                        </div>
                        <div class="consent-actions">
                            <button type="button" class="consent-btn consent-btn-deny" id="vault-cancel">Cancelar</button>
                            <button type="submit" class="consent-btn consent-btn-grant" id="vault-submit">
                                ${isSetup ? 'Criar PIN' : 'Desbloquear'}
                            </button>
                        </div>
                    </form>
                </div>
            `;

            const previouslyFocused = document.activeElement;
            document.body.appendChild(overlay);

            const $ = (id) => overlay.querySelector(`#${id}`);
            const form = $('vault-form');
            const input = $('vault-pin');
            const confirmInput = isSetup ? $('vault-pin-confirm') : null;
            const submitBtn = $('vault-submit');
            const cancelBtn = $('vault-cancel');
            const banner = $('vault-error');
            let busy = false;

            const showError = (text) => {
                banner.textContent = text || '';
                banner.hidden = !text;
            };
            if (message) showError(message);

            const onlyDigits = (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); };
            input.addEventListener('input', onlyDigits);
            if (confirmInput) confirmInput.addEventListener('input', onlyDigits);

            const close = (result) => {
                document.removeEventListener('keydown', onKey);
                // Não deixar o PIN no DOM
                input.value = '';
                if (confirmInput) confirmInput.value = '';
                overlay.remove();
                if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                    previouslyFocused.focus();
                }
                resolve(result);
            };

            const onKey = (e) => {
                if (e.key === 'Escape' && !busy) {
                    close({ cancelled: true });
                    return;
                }
                if (e.key === 'Tab') {
                    const focaveis = [...overlay.querySelectorAll('input, button')]
                        .filter((el) => !el.disabled);
                    if (focaveis.length === 0) return;
                    const primeiro = focaveis[0];
                    const ultimo = focaveis[focaveis.length - 1];
                    if (!overlay.contains(document.activeElement)) {
                        e.preventDefault();
                        primeiro.focus();
                    } else if (e.shiftKey && document.activeElement === primeiro) {
                        e.preventDefault();
                        ultimo.focus();
                    } else if (!e.shiftKey && document.activeElement === ultimo) {
                        e.preventDefault();
                        primeiro.focus();
                    }
                }
            };
            document.addEventListener('keydown', onKey);

            cancelBtn.addEventListener('click', () => { if (!busy) close({ cancelled: true }); });

            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                if (busy) return;
                showError('');

                const value = input.value;
                if (!PIN_REGEX.test(value)) {
                    showError('O PIN deve ter exatamente 6 dígitos numéricos.');
                    input.focus();
                    return;
                }

                if (!isSetup) {
                    close({ pin: value });
                    return;
                }

                if (confirmInput.value !== value) {
                    showError('Os PINs não conferem.');
                    confirmInput.focus();
                    return;
                }

                busy = true;
                submitBtn.disabled = true;
                cancelBtn.disabled = true;
                submitBtn.textContent = 'Criando…';
                try {
                    await apiRequest('/auth/vault/setup', 'POST', { pin: value });
                    close({ pin: value });
                } catch (err) {
                    if (err && err.status === 409) {
                        // Já existe PIN: troca para o desbloqueio
                        close({ switchToUnlock: true });
                        return;
                    }
                    busy = false;
                    submitBtn.disabled = false;
                    cancelBtn.disabled = false;
                    submitBtn.textContent = 'Criar PIN';
                    showError((err && err.message) || 'Não foi possível criar o PIN. Tente novamente.');
                }
            });

            overlay.querySelector('.vault-modal').focus();
            input.focus();
        });
    }

    // ── API pública ─────────────────────────────────────────────────────

    /**
     * Garante o cofre aberto. Retorna o PIN (string) ou null se o usuário cancelar.
     * Chamadas simultâneas compartilham o mesmo modal.
     */
    async function ensureUnlocked({ errorMessage = null, forceSetup = false } = {}) {
        if (pin !== null && !forceSetup) {
            arm();
            return pin;
        }
        if (inflight) return inflight;

        inflight = (async () => {
            try {
                let mode = 'setup';
                let message = errorMessage;
                if (!forceSetup) {
                    const status = await apiRequest('/auth/vault/status', 'GET');
                    mode = status && status.configurado ? 'unlock' : 'setup';
                }
                for (;;) {
                    const result = await openModal(mode, message);
                    if (result.pin) {
                        setPin(result.pin);
                        return result.pin;
                    }
                    if (result.switchToUnlock) {
                        mode = 'unlock';
                        message = 'Você já tem um PIN configurado. Digite-o para continuar.';
                        continue;
                    }
                    return null; // cancelado
                }
            } finally {
                inflight = null;
            }
        })();
        return inflight;
    }

    class VaultCancelledError extends Error {
        constructor() {
            super('Operação cancelada: o PIN do cofre é necessário.');
            this.name = 'VaultCancelledError';
        }
    }

    /**
     * Executa fn(pin) garantindo o cofre aberto e tratando os erros VAULT_*:
     *  - VAULT_PIN_INVALID / VAULT_PIN_REQUIRED → limpa o PIN e pede de novo
     *  - VAULT_NOT_CONFIGURED → abre a criação do PIN
     * Lança VaultCancelledError se o usuário cancelar o modal.
     * Nenhum desses erros desloga o usuário (só 401 desloga).
     */
    async function run(fn, { maxAttempts = 3 } = {}) {
        let errorMessage = null;
        let forceSetup = false;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const current = await ensureUnlocked({ errorMessage, forceSetup });
            if (current === null) throw new VaultCancelledError();
            forceSetup = false;
            errorMessage = null;

            try {
                return await fn(current);
            } catch (err) {
                const code = err && err.code;
                if (code === 'VAULT_PIN_INVALID') {
                    clear();
                    errorMessage = 'PIN incorreto. Tente novamente.';
                } else if (code === 'VAULT_PIN_REQUIRED') {
                    clear();
                } else if (code === 'VAULT_NOT_CONFIGURED') {
                    clear();
                    forceSetup = true;
                } else {
                    throw err;
                }
            }
        }
        throw new ApiError('Não foi possível validar o PIN do cofre.', {
            status: 403,
            code: 'VAULT_PIN_INVALID',
        });
    }

    // Timeout configurável por js/config (opcional): window.APP_CONFIG.VAULT_IDLE_TIMEOUT_MINUTES
    const configured = window.APP_CONFIG && window.APP_CONFIG.VAULT_IDLE_TIMEOUT_MINUTES;
    if (configured !== undefined) {
        try { setIdleTimeoutMinutes(configured); } catch (e) { /* mantém o padrão */ }
    }

    return {
        DEFAULT_IDLE_MINUTES,
        VaultCancelledError,
        isUnlocked,
        ensureUnlocked,
        run,
        clear,
        setIdleTimeoutMinutes,
        getIdleTimeoutMinutes,
    };
})();

window.VaultSession = VaultSession;
