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
    ((window.APP_CONFIG?.API_URL || 'https://web-production-6e0b1ea9.up.railway.app') + '/api/v1');

class ConsentManager {
    constructor() {
        this.consents = {};
        this.purposes = [];
        this.initialized = false;
        this._perfilLgpdPendente = false; // ← NOVO: flag para 409
        this._profileModalPromise = null; // evita abrir dois formulários de cadastro ao mesmo tempo
    }

    /**
     * Inicializa o manager carregando o estado atual dos consentimentos.
     * Retorna true se inicializou com sucesso, false caso contrário.
     *
     * Se o backend responder 409 `usuario_sem_perfil_lgpd`, abre o formulário de
     * cadastro LGPD (openProfileForm). Com o cadastro concluído, recarrega o estado
     * uma única vez. Passe { promptProfile: false } para não abrir o formulário.
     */
    async init({ promptProfile = true } = {}) {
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

                if (promptProfile && await this.openProfileForm()) {
                    // Perfil criado (201) ou já existente (200): recarrega sem reabrir o formulário
                    return this.init({ promptProfile: false });
                }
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

        // ── Perfil LGPD pendente: o formulário já foi oferecido em init() e o usuário
        //    adiou. Mostra aviso com botão para retomar o cadastro. ──
        if (this._perfilLgpdPendente) {
            container.innerHTML = `
                <div class="consent-settings">
                    <h2>Privacidade e Consentimentos</h2>
                    <div class="consent-notice" style="border-color: var(--warning, #f59e0b); background: #fef3c7;">
                        <p><strong>⚠️ Cadastro LGPD pendente</strong></p>
                        <p>Para gerenciar seus consentimentos e usar a transcrição e a geração
                        de notas por IA, complete seu cadastro profissional.</p>
                        <p style="margin-top: 0.75rem;">
                            <button type="button" class="consent-btn consent-btn-grant" id="perfil-complete-btn">
                                Completar cadastro
                            </button>
                        </p>
                        <p>Dúvidas? Fale com o DPO:
                        <a href="mailto:dpo@inurseapp.com">dpo@inurseapp.com</a></p>
                    </div>
                </div>
            `;
            container.querySelector('#perfil-complete-btn').addEventListener('click', async () => {
                if (await this.openProfileForm()) {
                    await this.init({ promptProfile: false });
                    if (this.initialized) await this.showConsentSettings(containerId);
                }
            });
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

    // ── Cadastro do perfil LGPD (POST /usuarios/perfil-lgpd) ─────────

    /**
     * Abre o formulário de cadastro do perfil LGPD.
     * Retorna Promise<boolean>: true se o perfil foi criado (201) ou já existia (200);
     * false se o usuário adiou ("Preencher depois" / ESC).
     * Chamadas simultâneas compartilham o mesmo formulário.
     */
    openProfileForm() {
        if (!this._profileModalPromise) {
            this._profileModalPromise = this._renderProfileForm().finally(() => {
                this._profileModalPromise = null;
            });
        }
        return this._profileModalPromise;
    }

    _renderProfileForm() {
        // Rótulo exibido → valor aceito pelo backend (enum CategoriaProfissional)
        const categorias = [
            ['ENFERMEIRO', 'enfermeiro', 'Enfermeiro(a)'],
            ['TECNICO_ENFERMAGEM', 'tecnico', 'Técnico(a) de Enfermagem'],
            ['AUXILIAR_ENFERMAGEM', 'auxiliar', 'Auxiliar de Enfermagem'],
        ];
        const ufs = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS',
            'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'consent-overlay';
            overlay.innerHTML = `
                <div class="consent-modal perfil-modal" role="dialog" aria-modal="true"
                     aria-labelledby="perfil-title" aria-describedby="perfil-subtitle" tabindex="-1">
                    <div class="consent-header">
                        <div class="consent-icon">🪪</div>
                        <h2 id="perfil-title">Complete seu cadastro profissional</h2>
                    </div>
                    <form id="perfil-form" novalidate>
                        <div class="consent-body perfil-body">
                            <p class="consent-description" id="perfil-subtitle">
                                Para utilizar os recursos de IA, precisamos dos seus dados
                                profissionais conforme a LGPD.
                            </p>
                            <p class="perfil-hint">CPF e COREN são armazenados criptografados.</p>

                            <div class="perfil-error-banner" id="perfil-error" role="alert" hidden></div>

                            <div class="perfil-field">
                                <label for="perfil-nome">Nome completo *</label>
                                <input type="text" id="perfil-nome" maxlength="200" autocomplete="name" required>
                                <small class="perfil-error" id="perfil-err-nome"></small>
                            </div>

                            <div class="perfil-field">
                                <label for="perfil-cpf">CPF *</label>
                                <input type="text" id="perfil-cpf" inputmode="numeric"
                                       placeholder="000.000.000-00" maxlength="14" autocomplete="off" required>
                                <small class="perfil-error" id="perfil-err-cpf"></small>
                            </div>

                            <div class="perfil-field">
                                <label for="perfil-categoria">Categoria profissional *</label>
                                <select id="perfil-categoria" required>
                                    <option value="">Selecione…</option>
                                    ${categorias.map(([, valor, rotulo]) =>
                                        `<option value="${valor}">${rotulo}</option>`).join('')}
                                </select>
                                <small class="perfil-error" id="perfil-err-categoria"></small>
                            </div>

                            <div class="perfil-row">
                                <div class="perfil-field">
                                    <label for="perfil-coren">Nº do COREN *</label>
                                    <input type="text" id="perfil-coren" inputmode="numeric"
                                           maxlength="12" autocomplete="off" required>
                                    <small class="perfil-error" id="perfil-err-coren"></small>
                                </div>
                                <div class="perfil-field perfil-field-uf">
                                    <label for="perfil-uf">UF *</label>
                                    <select id="perfil-uf" required>
                                        <option value="">UF</option>
                                        ${ufs.map(uf => `<option value="${uf}">${uf}</option>`).join('')}
                                    </select>
                                    <small class="perfil-error" id="perfil-err-uf"></small>
                                </div>
                            </div>

                            <div class="perfil-field">
                                <label for="perfil-telefone">Telefone (opcional)</label>
                                <input type="text" id="perfil-telefone" inputmode="tel"
                                       placeholder="(00) 00000-0000" maxlength="15" autocomplete="tel">
                                <small class="perfil-error" id="perfil-err-telefone"></small>
                            </div>

                            <div class="perfil-check">
                                <label>
                                    <input type="checkbox" id="perfil-aceite-termos">
                                    <span>Li e aceito os
                                        <a href="https://inurseapp.com/termos.html" target="_blank"
                                           rel="noopener noreferrer">Termos de Uso</a> *</span>
                                </label>
                                <small class="perfil-error" id="perfil-err-aceite_termos"></small>
                            </div>
                            <div class="perfil-check">
                                <label>
                                    <input type="checkbox" id="perfil-aceite-privacidade">
                                    <span>Li e aceito a
                                        <a href="https://inurseapp.com/privacidade.html" target="_blank"
                                           rel="noopener noreferrer">Política de Privacidade</a> *</span>
                                </label>
                                <small class="perfil-error" id="perfil-err-aceite_privacidade"></small>
                            </div>
                        </div>

                        <div class="consent-actions">
                            <button type="button" class="consent-btn consent-btn-deny" id="perfil-later">
                                Preencher depois
                            </button>
                            <button type="submit" class="consent-btn consent-btn-grant" id="perfil-submit">
                                Concluir cadastro
                            </button>
                        </div>
                    </form>
                </div>
            `;

            const previouslyFocused = document.activeElement;
            document.body.appendChild(overlay);

            const $ = (id) => overlay.querySelector(`#${id}`);
            const form = $('perfil-form');
            const submitBtn = $('perfil-submit');
            const laterBtn = $('perfil-later');
            let submitting = false;

            const close = (result) => {
                document.removeEventListener('keydown', onKey);
                overlay.remove();
                if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                    previouslyFocused.focus();
                }
                resolve(result);
            };

            const onKey = (e) => {
                if (e.key === 'Escape' && !submitting) {
                    close(false);
                    return;
                }
                // Mantém o foco dentro do modal enquanto ele estiver aberto
                if (e.key === 'Tab') {
                    const focaveis = [...overlay.querySelectorAll(
                        'input, select, button, a[href]'
                    )].filter(el => !el.disabled && !el.closest('[hidden]'));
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

            laterBtn.addEventListener('click', () => { if (!submitting) close(false); });

            // Máscaras
            $('perfil-cpf').addEventListener('input', (e) => {
                e.target.value = this._maskCpf(e.target.value);
            });
            $('perfil-telefone').addEventListener('input', (e) => {
                e.target.value = this._maskPhone(e.target.value);
            });
            $('perfil-coren').addEventListener('input', (e) => {
                e.target.value = e.target.value.replace(/\D/g, '');
            });

            // Mostra/limpa o erro de um campo e destaca o campo (ou checkbox) correspondente
            const setFieldError = (key, message) => {
                const el = overlay.querySelector(`#perfil-err-${key}`);
                if (!el) return;
                el.textContent = message || '';
                const wrapper = el.closest('.perfil-field, .perfil-check');
                if (wrapper) wrapper.classList.toggle('has-error', Boolean(message));
                const control = wrapper && wrapper.querySelector('input, select');
                if (control) control.setAttribute('aria-invalid', message ? 'true' : 'false');
            };
            const focusField = (key) => {
                const id = { aceite_termos: 'perfil-aceite-termos', aceite_privacidade: 'perfil-aceite-privacidade' }[key]
                    || `perfil-${key}`;
                const el = $(id);
                if (el) el.focus();
            };
            const showBanner = (message) => {
                const el = $('perfil-error');
                el.textContent = message || '';
                el.hidden = !message;
            };

            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                if (submitting) return;

                const values = {
                    nome_completo: $('perfil-nome').value.trim(),
                    cpf: $('perfil-cpf').value.replace(/\D/g, ''),
                    categoria_profissional: $('perfil-categoria').value,
                    coren: $('perfil-coren').value.replace(/\D/g, ''),
                    coren_uf: $('perfil-uf').value.toUpperCase(),
                    telefone: $('perfil-telefone').value.replace(/\D/g, ''),
                    aceite_termos: $('perfil-aceite-termos').checked,
                    aceite_privacidade: $('perfil-aceite-privacidade').checked,
                };

                const errors = this._validateProfile(values);
                ['nome', 'cpf', 'categoria', 'coren', 'uf', 'telefone', 'aceite_termos', 'aceite_privacidade']
                    .forEach(k => setFieldError(k, errors[k]));
                showBanner('');
                const firstError = Object.keys(errors)[0];
                if (firstError) {
                    focusField(firstError);
                    return;
                }

                submitting = true;
                submitBtn.disabled = true;
                laterBtn.disabled = true;
                submitBtn.textContent = 'Salvando…';

                try {
                    const result = await this._fetch('/usuarios/perfil-lgpd', {
                        method: 'POST',
                        body: JSON.stringify({
                            ...values,
                            telefone: values.telefone || null,
                        }),
                    });
                    // 201 perfil_criado → avisa; 200 perfil_existente → fecha em silêncio
                    if (result && result.status === 'perfil_criado') {
                        this._showToast('Cadastro LGPD concluído');
                    }
                    // Perfil existe: o caller recarrega o status (init) e o fluxo segue
                    this._perfilLgpdPendente = false;
                    close(true);
                } catch (err) {
                    submitting = false;
                    submitBtn.disabled = false;
                    laterBtn.disabled = false;
                    submitBtn.textContent = 'Concluir cadastro';

                    // Erros que pertencem a um campo aparecem inline no próprio campo;
                    // o restante vai para o aviso no topo do formulário.
                    const { fields, banner } = this._mapProfileError(err, values);
                    Object.entries(fields).forEach(([k, msg]) => setFieldError(k, msg));
                    showBanner(banner);
                    const primeiro = Object.keys(fields)[0];
                    if (primeiro) focusField(primeiro);
                }
            });

            $('perfil-nome').focus();
        });
    }

    /**
     * Converte um erro do POST /usuarios/perfil-lgpd em mensagens inline.
     * Retorna { fields: { chave_do_campo: mensagem }, banner: string }.
     *
     *   400 → aceites não marcados: destaca os checkboxes
     *   409 → CPF ou COREN já cadastrado: mensagem do servidor no campo correspondente
     *   422 → CPF inválido (string) ou erro de validação por campo (lista do Pydantic)
     */
    _mapProfileError(err, values = {}) {
        const detail = err._detail;
        const texto = typeof detail === 'string' ? detail : (err.message || '');
        // Campo do payload (backend) → chave dos campos do formulário
        const chaveDoCampo = {
            nome_completo: 'nome', cpf: 'cpf', categoria_profissional: 'categoria',
            coren: 'coren', coren_uf: 'uf', telefone: 'telefone',
            aceite_termos: 'aceite_termos', aceite_privacidade: 'aceite_privacidade',
        };

        switch (err._status) {
            case 400: {
                const fields = {};
                if (!values.aceite_termos) fields.aceite_termos = 'Aceite obrigatório.';
                if (!values.aceite_privacidade) fields.aceite_privacidade = 'Aceite obrigatório.';
                if (Object.keys(fields).length === 0) {
                    fields.aceite_termos = 'Aceite obrigatório.';
                    fields.aceite_privacidade = 'Aceite obrigatório.';
                }
                return {
                    fields,
                    banner: texto || 'É necessário aceitar os Termos de Uso e a Política de Privacidade.',
                };
            }
            case 401:
                return { fields: {}, banner: 'Sua sessão expirou. Faça login novamente.' };
            case 409: {
                const msg = texto || 'CPF ou COREN já cadastrado por outro profissional.';
                if (/CPF/i.test(msg)) return { fields: { cpf: msg }, banner: '' };
                if (/COREN/i.test(msg)) return { fields: { coren: msg }, banner: '' };
                return { fields: {}, banner: msg };
            }
            case 422: {
                if (typeof detail === 'string') {
                    return /CPF/i.test(detail)
                        ? { fields: { cpf: 'CPF inválido' }, banner: '' }
                        : { fields: {}, banner: detail };
                }
                const fields = {};
                if (Array.isArray(detail)) {
                    for (const d of detail) {
                        const campo = Array.isArray(d?.loc) ? d.loc[d.loc.length - 1] : null;
                        const chave = chaveDoCampo[campo];
                        if (chave) fields[chave] = chave === 'cpf' ? 'CPF inválido' : 'Valor inválido.';
                    }
                }
                return Object.keys(fields).length
                    ? { fields, banner: '' }
                    : { fields: {}, banner: 'Dados inválidos. Revise os campos e tente novamente.' };
            }
            case undefined:
                return {
                    fields: {},
                    banner: 'Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.',
                };
            default:
                return { fields: {}, banner: 'Não foi possível concluir o cadastro. Tente novamente em instantes.' };
        }
    }

    _validateProfile(v) {
        const errors = {};
        if (!v.nome_completo) errors.nome = 'Informe seu nome completo.';
        else if (v.nome_completo.length > 200) errors.nome = 'Máximo de 200 caracteres.';

        if (v.cpf.length !== 11) errors.cpf = 'Informe os 11 dígitos do CPF.';
        else if (!this._isValidCpf(v.cpf)) errors.cpf = 'CPF inválido';

        if (!v.categoria_profissional) errors.categoria = 'Selecione a categoria profissional.';

        if (!v.coren) errors.coren = 'Informe o número do COREN (apenas números).';
        if (!/^[A-Z]{2}$/.test(v.coren_uf)) errors.uf = 'Selecione a UF.';

        if (v.telefone && v.telefone.length !== 10 && v.telefone.length !== 11) {
            errors.telefone = 'Telefone inválido. Use DDD + número.';
        }
        if (!v.aceite_termos) errors.aceite_termos = 'Aceite obrigatório.';
        if (!v.aceite_privacidade) errors.aceite_privacidade = 'Aceite obrigatório.';
        return errors;
    }

    /** Mesmo algoritmo do backend (_validar_cpf em app/api/usuarios.py). */
    _isValidCpf(cpf) {
        if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
        const dv = (len) => {
            let soma = 0;
            for (let i = 0; i < len; i++) soma += Number(cpf[i]) * (len + 1 - i);
            return (soma * 10 % 11) % 10;
        };
        return dv(9) === Number(cpf[9]) && dv(10) === Number(cpf[10]);
    }

    _maskCpf(value) {
        const d = value.replace(/\D/g, '').slice(0, 11);
        if (d.length <= 3) return d;
        if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
        if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
        return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
    }

    _maskPhone(value) {
        const d = value.replace(/\D/g, '').slice(0, 11);
        if (d.length === 0) return '';
        if (d.length <= 2) return `(${d}`;
        if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
        if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
        return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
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
            // detail pode ser string, objeto {code, message} ou lista (422 do FastAPI)
            const detail = error.detail;
            let message;
            if (typeof detail === 'string') {
                message = detail;
            } else if (Array.isArray(detail)) {
                message = detail.map(d => d?.msg).filter(Boolean).join('; ');
            } else {
                message = detail?.message;
            }
            const err = new Error(message || `HTTP ${response.status}`);
            err._status = response.status;
            err._code = detail?.code || null;
            err._detail = detail;
            throw err;
        }

        return response.json();
    }
}

// Singleton para uso global
const consentManager = new ConsentManager();

window.ConsentManager = ConsentManager;
window.consentManager = consentManager;
