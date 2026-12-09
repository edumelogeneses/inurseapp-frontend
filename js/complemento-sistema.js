/**
 * Complemento por sistema ("Sistemas Não Abordados")
 *
 * "Incluir" abre, dentro do próprio card, um mini-gravador só para aquele sistema.
 * Ao enviar:
 *   1. consentimentos de IA (transcrição + estruturação SOAP)
 *   2. cofre (PIN) destravado na sessão (VaultSession)
 *   3. POST /audios/upload → POST /audios/{id}/transcribe (Groq)
 *   4. POST /notes/{id}/complement com o sistema, a seção alvo e X-Vault-Pin
 *      (o backend de-identifica antes do LLM e re-identifica o complemento)
 *   5. o trecho gerado é anexado à seção (S/O/A/P) e o card vira "incluído".
 *
 * Reaproveita do dashboard.js: appState, ensureAIConsents, withConsentRetry,
 * waitForTranscription e isAlreadyTranscribedError.
 */

// Categoria do sistema → seção da nota (mesmo mapa da implementação original)
const TARGET_SECTION_MAP = {
    sinais_vitais: 'objective',
    exame_fisico: 'objective',
    respiracao: 'objective',
    circulacao: 'objective',
    integridade_pele: 'objective',
    eliminacao_urinaria: 'subjective',
    eliminacao_intestinal: 'subjective',
    nutricao: 'subjective',
    cognicao_percepcao: 'subjective',
    dor: 'subjective',
    sono_repouso: 'subjective',
    sexualidade: 'subjective',
    papeis_relacoes: 'subjective'
};

const SECTION_FIELD_IDS = {
    subjective: 'soap-subjective',
    objective: 'soap-objective',
    assessment: 'soap-assessment',
    plan: 'soap-plan'
};

const SECTION_LABELS = {
    subjective: 'Subjetivo',
    objective: 'Objetivo',
    assessment: 'Avaliação',
    plan: 'Plano'
};

/**
 * Resolve a seção SOAP destino a partir da categoria (ou do nome) do sistema
 */
function getTargetSection(categoria) {
    const key = String(categoria || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .replace(/[\s/]+/g, '_');
    return TARGET_SECTION_MAP[key] || 'assessment';
}

const ComplementoSistema = {
    // Um único mini-gravador ativo por vez: { card, sistema, index, recorder, ui, estado, ... }
    ativo: null,

    abrir(card, sistema, index) {
        if (this.ativo && this.ativo.card === card) return;
        if (this.ativo && this.ativo.estado === 'enviando') {
            showToast('Aguarde o envio do complemento em andamento.', 'warning');
            return;
        }
        this.fechar();

        const ui = this._montarPainel(sistema);
        card.appendChild(ui.painel);

        const sessao = {
            card,
            sistema,
            index,
            ui,
            estado: 'ocioso',
            recorder: new AudioRecorder({
                canvas: ui.canvas,
                timerElement: ui.timer,
                auxiliary: true
            }),
            audioUrl: null,
            audioId: null,
            transcrito: false
        };
        this.ativo = sessao;

        ui.btnGravar.addEventListener('click', () => this.iniciar());
        ui.btnParar.addEventListener('click', () => this.parar());
        ui.btnRegravar.addEventListener('click', () => this.regravar());
        ui.btnEnviar.addEventListener('click', () => this.enviar());
        ui.btnCancelar.addEventListener('click', () => this.fechar());
        this._atualizarUI();
    },

    fechar() {
        const sessao = this.ativo;
        if (!sessao) return;
        if (sessao.estado === 'enviando') return;

        try {
            sessao.recorder.reset();
            sessao.recorder.releaseMicrophone();
        } catch (error) {
            console.error('Erro ao encerrar o mini-gravador:', error);
        }
        if (sessao.audioUrl) URL.revokeObjectURL(sessao.audioUrl);
        if (sessao.ui.painel.parentNode) sessao.ui.painel.parentNode.removeChild(sessao.ui.painel);
        this.ativo = null;
    },

    async iniciar() {
        const s = this.ativo;
        if (!s || s.estado === 'gravando' || s.estado === 'enviando') return;

        try {
            if (!s.recorder.stream) await s.recorder.initialize();
        } catch (error) {
            showToast(error.message, 'error');
            return;
        }

        s.recorder.audioBlob = null;
        s.audioId = null;
        s.transcrito = false;
        s.recorder.mediaRecorder.addEventListener('stop', () => {
            // O listener do próprio AudioRecorder (createAudioBlob) já rodou
            s.recorder.releaseMicrophone();
            this._mostrarPreview();
        }, { once: true });
        s.recorder.start();
        s.estado = 'gravando';
        this._atualizarUI();
    },

    parar() {
        const s = this.ativo;
        if (!s || s.estado !== 'gravando') return;
        s.recorder.stop();
    },

    regravar() {
        const s = this.ativo;
        if (!s || s.estado === 'enviando') return;
        if (s.audioUrl) {
            URL.revokeObjectURL(s.audioUrl);
            s.audioUrl = null;
        }
        s.recorder.audioBlob = null;
        s.audioId = null;
        s.transcrito = false;
        s.estado = 'ocioso';
        s.ui.timer.textContent = '00:00';
        this._status('');
        this._atualizarUI();
    },

    _mostrarPreview() {
        const s = this.ativo;
        if (!s) return;
        const blob = s.recorder.getAudioBlob();
        if (!blob || blob.size === 0) {
            s.estado = 'ocioso';
            showToast('Nenhum áudio foi capturado. Tente gravar novamente.', 'warning');
            this._atualizarUI();
            return;
        }
        s.audioUrl = URL.createObjectURL(blob);
        s.ui.audio.src = s.audioUrl;
        s.estado = 'gravado';
        this._atualizarUI();
    },

    /**
     * Upload → transcrição → /complement. Cada etapa concluída fica guardada na sessão:
     * se uma etapa posterior falhar, o novo clique em "Enviar" retoma dali (não reenvia
     * o áudio nem repete a transcrição).
     */
    async enviar() {
        const s = this.ativo;
        if (!s || s.estado !== 'gravado') return;

        const noteId = appState.currentNoteId;
        if (!noteId) {
            showToast('Gere a nota antes de gravar um complemento.', 'warning');
            return;
        }

        if (typeof ensureAIConsents === 'function' &&
            !(await ensureAIConsents(['transcricao_ia', 'estruturacao_soap']))) {
            return;
        }

        if (!(await VaultSession.ensureUnlocked())) {
            showToast('O PIN do cofre é necessário para complementar a nota.', 'warning');
            return;
        }

        s.estado = 'enviando';
        this._atualizarUI();

        try {
            if (!s.audioId) {
                this._status('Enviando áudio...');
                const formData = new FormData();
                formData.append('file', s.recorder.getAudioBlob(), 'complemento.webm');
                formData.append('environment', appState.selectedEnvironment);
                formData.append('specialty', appState.selectedSpecialty);
                const audio = await withConsentRetry(() =>
                    apiRequest('/audios/upload', 'POST', formData, true)
                );
                s.audioId = audio.id;
            }

            if (!s.transcrito) {
                this._status('Transcrevendo...');
                await this._transcrever(s.audioId);
                s.transcrito = true;
            }

            this._status('Complementando a nota...');
            const targetSection = getTargetSection(s.sistema.categoria || s.sistema.sistema);
            const payload = {
                audio_id: s.audioId,
                systems_to_address: [s.sistema.sistema],
                target_section: targetSection
            };
            const resposta = await withConsentRetry(() =>
                VaultSession.run((pin) =>
                    apiRequest(`/notes/${noteId}/complement`, 'POST', payload, false, { 'X-Vault-Pin': pin })
                )
            );

            this._anexar(targetSection, resposta);
            this._marcarIncluido(s, targetSection);
        } catch (error) {
            s.estado = 'gravado';
            this._status('');
            this._atualizarUI();
            if (error && error.name === 'VaultCancelledError') {
                showToast('Complemento cancelado: o PIN do cofre é necessário.', 'warning');
            } else if (error && error.code === 'CONSENT_REQUIRED') {
                showToast('Consentimento necessário para complementar a nota. Revise em Privacidade.', 'warning');
            } else {
                console.error('Erro ao processar complemento:', error);
                showToast('Erro ao processar complemento: ' + (error && error.message), 'error');
            }
        }
    },

    async _transcrever(audioId) {
        let pronto = false;
        try {
            const resposta = await apiRequest(`/audios/${audioId}/transcribe`, 'POST');
            pronto = !!resposta && (resposta.status === 'transcribed' || resposta.status === 'completed');
        } catch (error) {
            if (!isAlreadyTranscribedError(error)) throw error;
        }
        if (!pronto) await waitForTranscription(audioId);
    },

    /**
     * Anexa o trecho gerado ao fim da seção, preservando edições manuais do textarea.
     */
    _anexar(secao, resposta) {
        const campo = document.getElementById(SECTION_FIELD_IDS[secao] || SECTION_FIELD_IDS.assessment);
        if (!campo) return;

        const trecho = resposta && resposta.complement_text;
        if (trecho) {
            const atual = campo.value.replace(/\s+$/, '');
            campo.value = atual ? `${atual}\n\n${trecho}` : trecho;
        } else if (resposta && typeof resposta[secao] === 'string') {
            campo.value = resposta[secao];
        }
    },

    _marcarIncluido(s, secao) {
        if (typeof soapGenerator !== 'undefined') soapGenerator.includedSystems.push(s.index);

        const card = s.card;
        const acoes = card.querySelector('.sistema-actions');
        if (acoes) {
            acoes.innerHTML = '';
            const marca = document.createElement('span');
            marca.className = 'sistema-incluido';
            marca.textContent = `✓ Incluído em ${SECTION_LABELS[secao] || 'Avaliação'}`;
            acoes.appendChild(marca);
        }
        card.classList.add('sistema-item-incluido');

        s.estado = 'concluido';
        this.ativo = null;
        s.recorder.reset();
        s.recorder.releaseMicrophone();
        if (s.audioUrl) URL.revokeObjectURL(s.audioUrl);
        if (s.ui.painel.parentNode) s.ui.painel.parentNode.removeChild(s.ui.painel);

        showToast(`Complemento de ${s.sistema.sistema} incluído em ${SECTION_LABELS[secao] || 'Avaliação'}`, 'success');
    },

    _status(texto) {
        if (this.ativo) this.ativo.ui.status.textContent = texto;
    },

    _atualizarUI() {
        const s = this.ativo;
        if (!s) return;
        const { ui, estado } = s;
        const gravando = estado === 'gravando';
        const gravado = estado === 'gravado' || estado === 'enviando';
        const enviando = estado === 'enviando';

        ui.btnGravar.hidden = gravando || gravado;
        ui.btnParar.hidden = !gravando;
        ui.preview.hidden = !gravado;
        ui.canvas.hidden = !gravando;
        ui.btnRegravar.disabled = enviando;
        ui.btnEnviar.disabled = enviando;
        ui.btnCancelar.disabled = enviando;
        ui.btnEnviar.textContent = enviando ? 'Enviando...' : '📤 Enviar complemento';
        if (estado === 'ocioso') ui.status.textContent = '';
        if (gravando) ui.status.textContent = 'Gravando...';
    },

    _montarPainel(sistema) {
        const el = (tag, className, texto) => {
            const e = document.createElement(tag);
            if (className) e.className = className;
            if (texto !== undefined) e.textContent = texto;
            return e;
        };
        const botao = (texto, className) => {
            const b = el('button', className, texto);
            b.type = 'button';
            return b;
        };

        const painel = el('div', 'complemento-panel');
        painel.appendChild(el('p', 'complemento-titulo', `🎤 Complemento: ${sistema.sistema}`));

        const canvas = el('canvas', 'complemento-visualizer');
        canvas.width = 400;
        canvas.height = 60;
        canvas.hidden = true;
        painel.appendChild(canvas);

        const controles = el('div', 'complemento-controles');
        const btnGravar = botao('🎤 Iniciar gravação', 'btn-comp-gravar');
        const btnParar = botao('⏹️ Finalizar', 'btn-comp-parar');
        const timer = el('span', 'complemento-timer', '00:00');
        controles.append(btnGravar, btnParar, timer);
        painel.appendChild(controles);

        const preview = el('div', 'complemento-preview');
        const audio = document.createElement('audio');
        audio.controls = true;
        const acoesPreview = el('div', 'complemento-preview-acoes');
        const btnRegravar = botao('Regravar', 'btn-comp-regravar');
        const btnEnviar = botao('📤 Enviar complemento', 'btn-comp-enviar');
        acoesPreview.append(btnRegravar, btnEnviar);
        preview.append(audio, acoesPreview);
        preview.hidden = true;
        painel.appendChild(preview);

        const status = el('p', 'complemento-status');
        status.setAttribute('aria-live', 'polite');
        painel.appendChild(status);

        const btnCancelar = botao('Cancelar', 'btn-comp-cancelar');
        painel.appendChild(btnCancelar);

        return { painel, canvas, timer, btnGravar, btnParar, preview, audio, btnRegravar, btnEnviar, status, btnCancelar };
    }
};

window.ComplementoSistema = ComplementoSistema;
window.getTargetSection = getTargetSection;
