/**
 * Dashboard Principal
 * Orquestra todo o fluxo de criação de notas SOAP
 */

// Estado global da aplicação
const appState = {
    currentStep: 'context',
    selectedEnvironment: null,
    selectedSpecialty: null,
    audioRecorder: null,
    uploadedAudioId: null,
    // id do áudio cuja transcrição já está pronta no servidor. Gravado pelo passo 2
    // (handleAudioUpload → ensureTranscribed); o "Gerar Nota SOAP" exige que seja igual
    // ao uploadedAudioId e NUNCA transcreve.
    transcribedAudioId: null,
    transcriptionPollMs: 2000,
    currentNoteId: null,
    user: null,
    // Resposta de GET /referenciais (habilitados + estado dos três referenciais)
    referenciais: null
};

// Inicialização
document.addEventListener('DOMContentLoaded', async () => {
    try {
        await initializeDashboard();
    } catch (error) {
        console.error('Erro ao inicializar dashboard:', error);
        showToast('Erro ao carregar dashboard', 'error');
    }
});

/**
 * Inicializa o dashboard
 */
async function initializeDashboard() {
    // Verificar autenticação
    const token = localStorage.getItem('access_token');
    if (!token) {
        window.location.href = '/login.html';
        return;
    }

    // Carregar informações do usuário
    await loadUserInfo();

    // Carregar contextos clínicos
    await loadClinicalContexts();

    // Referenciais de diagnóstico habilitados (seletor da nota + tela do gestor).
    // Falha aqui não impede o uso: o seletor cai no "neutro".
    await loadReferenciais();

    // Configurar event listeners
    setupEventListeners();

    // Inicializar gravador de áudio
    appState.audioRecorder = new AudioRecorder();

    showToast('Dashboard carregado com sucesso', 'success');
}

/**
 * Carrega informações do usuário
 */
async function loadUserInfo() {
    try {
        const response = await apiRequest('/auth/me', 'GET');
        appState.user = response;
        document.getElementById('user-name').textContent = response.name || response.email;
    } catch (error) {
        console.error('Erro ao carregar usuário:', error);
        // Se falhar, fazer logout
        logout();
    }
}

// ── Referenciais de diagnóstico ──────────────────────────────────────────────

const REFERENCIAL_PADRAO = 'neutro';

const REFERENCIAL_ESTADO_LABELS = {
    habilitado: { texto: 'Habilitado', cor: '#065f46', fundo: '#d1fae5' },
    requer_licenca: { texto: 'Requer licença — bloqueado', cor: '#92400e', fundo: '#fef3c7' },
    bloqueado: { texto: 'Desabilitado pelo gestor', cor: '#991b1b', fundo: '#fee2e2' }
};

/**
 * Carrega GET /referenciais e atualiza o seletor da nota e o acesso do gestor
 */
async function loadReferenciais() {
    try {
        appState.referenciais = await apiRequest('/referenciais', 'GET');
    } catch (error) {
        console.error('Erro ao carregar referenciais:', error);
        appState.referenciais = null;
    }
    renderReferencialSelector();

    const link = document.getElementById('referenciais-link');
    if (link) {
        link.style.display = appState.referenciais && appState.referenciais.pode_gerenciar ? '' : 'none';
    }
}

/**
 * Seletor da nota: lista só os referenciais habilitados; "neutro" pré-selecionado
 */
function renderReferencialSelector() {
    const select = document.getElementById('referencial');
    if (!select) return;

    const data = appState.referenciais;
    const opcoes = data
        ? (data.referenciais || []).filter(r => r.selecionavel)
        : [];
    // Sem resposta do servidor: só o neutro (livre e sempre disponível)
    const lista = opcoes.length > 0
        ? opcoes
        : [{ id: REFERENCIAL_PADRAO, nome: 'Neutro (Necessidades Humanas Básicas)', descricao: '' }];

    const anterior = select.value;
    select.innerHTML = '';
    lista.forEach(ref => {
        const option = document.createElement('option');
        option.value = ref.id;
        option.textContent = ref.nome;
        option.dataset.descricao = ref.descricao || '';
        select.appendChild(option);
    });

    const padrao = (data && data.padrao) || REFERENCIAL_PADRAO;
    const escolhido = lista.some(r => r.id === anterior)
        ? anterior
        : (lista.some(r => r.id === padrao) ? padrao : lista[0].id);
    select.value = escolhido;
    // Com uma única opção não há o que escolher
    select.disabled = lista.length === 1;
    updateReferencialDescricao();
}

function updateReferencialDescricao() {
    const select = document.getElementById('referencial');
    const hint = document.getElementById('referencial-descricao');
    if (!select || !hint) return;
    const option = select.options[select.selectedIndex];
    hint.textContent = (option && option.dataset.descricao) || '';
}

/**
 * Tela do gestor: os três referenciais e o estado de cada um (Fase 1: somente leitura —
 * os proprietários ficam travados até haver licença; o toggle real entra na Fase 2).
 */
async function openReferenciais(event) {
    if (event) event.preventDefault();

    const container = document.getElementById('referenciais-settings');
    const overlay = document.getElementById('referenciais-overlay');
    if (!container || !overlay) return;

    container.innerHTML = '<p class="loading" style="padding: 1.5rem;">Carregando referenciais...</p>';
    overlay.style.display = 'flex';

    try {
        const data = await apiRequest('/referenciais/configuracao', 'GET');
        container.innerHTML = renderReferenciaisGestor(data);
    } catch (error) {
        console.error('Erro ao carregar configuração dos referenciais:', error);
        overlay.style.display = 'none';
        const negado = error && error.code === 'GESTOR_REQUIRED';
        showToast(
            negado
                ? 'Apenas o gestor da conta pode gerenciar os referenciais.'
                : 'Erro ao carregar os referenciais de diagnóstico',
            negado ? 'warning' : 'error'
        );
    }
}

function renderReferenciaisGestor(data) {
    const itens = (data.referenciais || []).map(ref => {
        const estado = REFERENCIAL_ESTADO_LABELS[ref.estado] || REFERENCIAL_ESTADO_LABELS.requer_licenca;
        const travado = ref.estado === 'requer_licenca';
        return `
            <div class="referencial-item" data-referencial="${escapeHtml(ref.id)}">
                <div class="referencial-item-info">
                    <strong>${escapeHtml(ref.nome)}</strong>
                    <p>${escapeHtml(ref.descricao)}</p>
                </div>
                <span class="referencial-estado" style="color: ${estado.cor}; background: ${estado.fundo};">
                    ${travado ? '🔒 ' : ''}${estado.texto}
                </span>
            </div>`;
    }).join('');

    return `
        <div class="consent-header" style="padding: 1.25rem 1.5rem 0;">
            <h2 style="margin: 0 0 0.25rem;">🧭 Referenciais de diagnóstico</h2>
            <p class="subtitle" style="margin: 0;">
                Define quais referenciais os enfermeiros da conta podem escolher ao gerar uma nota.
                NANDA-I/NIC/NOC e CIPE® são proprietários e só ficam disponíveis após a licença.
            </p>
        </div>
        <div class="referenciais-lista" style="padding: 1rem 1.5rem;">${itens}</div>`;
}

function closeReferenciais() {
    const overlay = document.getElementById('referenciais-overlay');
    if (overlay) overlay.style.display = 'none';
}

/**
 * Carrega os contextos clínicos (ambientes e especialidades)
 */
async function loadClinicalContexts() {
    try {
        // Uma única chamada traz os 9 ambientes e seus pares de especialidade.
        // Formato: { environments: [{ value, label, specialties: [{ value, label }] }] }
        // `value` é o texto que o backend espera em `environment`/`specialty` no upload.
        const response = await apiRequest('/clinical-context', 'GET');
        const environments = response.environments || [];

        const environmentSelect = document.getElementById('environment');
        environmentSelect.innerHTML = '<option value="">Selecione o ambiente</option>';

        environments.forEach(env => {
            const option = document.createElement('option');
            option.value = env.value;
            option.textContent = env.label;
            environmentSelect.appendChild(option);
        });

        // Guardar para a cascata (sem nova requisição ao trocar de ambiente)
        appState.environmentsData = environments;
    } catch (error) {
        console.error('Erro ao carregar contextos:', error);
        showToast('Erro ao carregar ambientes clínicos', 'error');
    }
}

/**
 * Popula o select de especialidades com as do ambiente escolhido (cascata)
 */
function loadSpecialties(environment) {
    const specialtySelect = document.getElementById('specialty');
    const env = (appState.environmentsData || []).find(e => e.value === environment);

    specialtySelect.innerHTML = '<option value="">Selecione a especialidade</option>';

    if (!env) {
        specialtySelect.disabled = true;
        return;
    }

    env.specialties.forEach(spec => {
        const option = document.createElement('option');
        option.value = spec.value;
        option.textContent = spec.label;
        specialtySelect.appendChild(option);
    });
    specialtySelect.disabled = false;
}

/**
 * Configura event listeners
 */
function setupEventListeners() {
    // Tabs
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Seleção de contexto
    document.getElementById('environment').addEventListener('change', (e) => {
        const environment = e.target.value;
        appState.selectedEnvironment = environment;

        // Trocar o ambiente invalida a especialidade anterior
        appState.selectedSpecialty = null;
        document.getElementById('btn-start-recording').disabled = true;

        if (environment) {
            loadSpecialties(environment);
        } else {
            document.getElementById('specialty').disabled = true;
            document.getElementById('specialty').innerHTML = '<option value="">Selecione primeiro o ambiente</option>';
            document.getElementById('btn-start-recording').disabled = true;
        }
    });

    document.getElementById('specialty').addEventListener('change', (e) => {
        const specialty = e.target.value;
        appState.selectedSpecialty = specialty;
        
        // Habilitar botão de continuar
        document.getElementById('btn-start-recording').disabled = !specialty;
    });

    // Botões de navegação
    document.getElementById('btn-start-recording').addEventListener('click', () => {
        goToStep('recording');
    });

    // Controles de gravação
    document.getElementById('btn-record').addEventListener('click', handleRecordStart);
    document.getElementById('btn-pause').addEventListener('click', handleRecordPause);
    document.getElementById('btn-stop').addEventListener('click', handleRecordStop);
    document.getElementById('btn-rerecord').addEventListener('click', handleRerecord);
    document.getElementById('btn-upload').addEventListener('click', handleAudioUpload);

    // Geração de SOAP
    document.getElementById('btn-generate-soap').addEventListener('click', handleGenerateSOAP);

    // Exportação
    document.getElementById('btn-copy-clipboard').addEventListener('click', () => {
        soapGenerator.copyToClipboard();
    });
    document.getElementById('btn-download-txt').addEventListener('click', () => {
        soapGenerator.downloadTXT();
    });
    document.getElementById('btn-download-pdf').addEventListener('click', () => {
        soapGenerator.downloadPDF();
    });

    // Nova nota
    document.getElementById('btn-new-note').addEventListener('click', resetToNewNote);

    // Logout
    document.getElementById('logout-btn').addEventListener('click', logout);

    // Privacidade e Consentimento (revisão das escolhas LGPD)
    document.getElementById('privacy-consent-link').addEventListener('click', openPrivacyConsent);
    document.getElementById('privacy-close').addEventListener('click', closePrivacyConsent);

    // Referenciais de diagnóstico: seletor da nota + tela do gestor
    document.getElementById('referencial').addEventListener('change', updateReferencialDescricao);
    document.getElementById('referenciais-link').addEventListener('click', openReferenciais);
    document.getElementById('referenciais-close').addEventListener('click', closeReferenciais);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closePrivacyConsent();
            closeReferenciais();
        }
    });
}

/**
 * Abre o modal de consentimento para o usuário revisar suas escolhas
 */
async function openPrivacyConsent(event) {
    event.preventDefault();

    if (typeof consentManager === 'undefined') {
        console.error('consentManager não carregado (js/consent-manager.js)');
        showToast('Não foi possível abrir as configurações de privacidade', 'error');
        return;
    }

    // Recarrega o estado atual antes de exibir os toggles
    consentManager.initialized = false;
    await consentManager.showConsentSettings('privacy-settings');

    // Perfil LGPD pendente (409): o overlay abre com o aviso amarelo do consentManager
    // e o toast reforça a mensagem
    if (consentManager.perfilPendente) {
        showToast(PERFIL_LGPD_PENDENTE_MSG, 'warning');
    } else if (!consentManager.initialized) {
        showToast('Erro ao carregar seus consentimentos', 'error');
        return;
    }

    document.getElementById('privacy-overlay').style.display = 'flex';
}

const PERFIL_LGPD_PENDENTE_MSG =
    'Complete seu cadastro LGPD para usar a transcrição e a geração de notas por IA.';

/**
 * Gate de consentimento LGPD antes de enviar dados à IA.
 * checkConsent() abre o modal se ainda não houver consentimento.
 * Retorna true apenas se TODAS as finalidades foram consentidas.
 */
async function ensureAIConsents(purposes = ['transcricao_ia', 'estruturacao_soap']) {
    if (typeof consentManager === 'undefined') {
        console.error('consentManager não carregado (js/consent-manager.js)');
        showToast('Não foi possível verificar seus consentimentos. Tente novamente.', 'error');
        return false;
    }

    const mensagens = {
        transcricao_ia: 'Consentimento para transcrição por IA é necessário para transcrever o áudio.',
        estruturacao_soap: 'Consentimento para estruturação SOAP é necessário.'
    };
    const gates = purposes.map((purpose) => [purpose, mensagens[purpose]]);

    for (const [purpose, mensagemNegado] of gates) {
        if (await consentManager.checkConsent(purpose)) continue;

        // Distinguir "usuário negou" de "não foi possível verificar"
        if (consentManager.perfilPendente) {
            showToast(PERFIL_LGPD_PENDENTE_MSG, 'warning');
        } else if (!consentManager.initialized) {
            showToast('Não foi possível verificar seus consentimentos. Tente novamente.', 'error');
        } else {
            showToast(mensagemNegado, 'warning');
        }
        return false;
    }

    return true;
}

/**
 * Acesso à UI tolerante a elemento ausente (HTML e JS podem estar em versões
 * diferentes): um indicador de status faltando nunca deve derrubar o fluxo.
 */
function setDisplay(id, value) {
    const el = document.getElementById(id);
    if (el) el.style.display = value;
    else console.warn(`[dashboard] elemento #${id} não encontrado`);
}

function setButtonDisabled(id, disabled) {
    const el = document.getElementById(id);
    if (el) el.disabled = disabled;
}

function closePrivacyConsent() {
    document.getElementById('privacy-overlay').style.display = 'none';
}

/**
 * Alterna entre tabs
 */
function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
    });

    document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');
    document.getElementById(`tab-${tabName}`).classList.add('active');

    if (tabName === 'historico') {
        loadNotesHistory();
    }
}

/**
 * Navega entre steps
 */
function goToStep(stepName) {
    document.querySelectorAll('.step').forEach(step => {
        step.classList.remove('active');
    });
    document.getElementById(`step-${stepName}`).classList.add('active');
    appState.currentStep = stepName;
}

/**
 * Handlers de gravação de áudio
 */
async function handleRecordStart() {
    try {
        if (appState.audioRecorder.isStopped()) {
            await appState.audioRecorder.initialize();
        }

        if (appState.audioRecorder.isPaused()) {
            appState.audioRecorder.resume();
        } else {
            appState.audioRecorder.start();
        }

        updateRecordingUI('recording');
    } catch (error) {
        console.error('Erro ao iniciar gravação:', error);
        showToast(error.message, 'error');
    }
}

function handleRecordPause() {
    appState.audioRecorder.pause();
    updateRecordingUI('paused');
}

function handleRecordStop() {
    appState.audioRecorder.stop();
    updateRecordingUI('stopped');
    
    // Mostrar preview do áudio
    const audioURL = appState.audioRecorder.getAudioURL();
    const audioPlayer = document.getElementById('audio-player');
    audioPlayer.src = audioURL;
    document.getElementById('audio-preview').style.display = 'block';
}

function handleRerecord() {
    appState.audioRecorder.reset();
    // Nova gravação = novo áudio: o upload/transcrição anteriores não valem mais
    appState.uploadedAudioId = null;
    appState.transcribedAudioId = null;
    document.getElementById('audio-preview').style.display = 'none';
    updateRecordingUI('idle');
}

function updateRecordingUI(state) {
    const statusElement = document.getElementById('recording-status');
    const btnRecord = document.getElementById('btn-record');
    const btnPause = document.getElementById('btn-pause');
    const btnStop = document.getElementById('btn-stop');

    // Reset classes
    statusElement.className = '';
    btnRecord.classList.remove('recording');

    switch (state) {
        case 'recording':
            statusElement.textContent = '🔴 Gravando';
            statusElement.className = 'status-recording';
            btnRecord.classList.add('recording');
            btnRecord.disabled = true;
            btnPause.disabled = false;
            btnStop.disabled = false;
            break;
        
        case 'paused':
            statusElement.textContent = '⏸️ Pausado';
            statusElement.className = 'status-paused';
            btnRecord.disabled = false;
            btnRecord.querySelector('.text').textContent = 'Retomar';
            btnPause.disabled = true;
            btnStop.disabled = false;
            break;
        
        case 'stopped':
            statusElement.textContent = '✅ Gravação finalizada';
            statusElement.className = 'status-stopped';
            btnRecord.disabled = true;
            btnPause.disabled = true;
            btnStop.disabled = true;
            break;
        
        case 'idle':
        default:
            statusElement.textContent = 'Aguardando';
            statusElement.className = 'status-idle';
            btnRecord.disabled = false;
            btnRecord.querySelector('.text').textContent = 'Iniciar Gravação';
            btnPause.disabled = true;
            btnStop.disabled = true;
            break;
    }
}

/**
 * Passo 2: envia o áudio e TRANSCREVE (única transcrição do fluxo).
 *
 * Idempotente por etapa: se o upload já aconteceu para esta gravação
 * (appState.uploadedAudioId), um novo clique NÃO reenvia o áudio; e se a transcrição
 * já está pronta, também não repete o POST /transcribe. Assim, uma falha na
 * transcrição pode ser repetida clicando de novo no mesmo botão.
 * O "Gerar Nota SOAP" (passo 3) só usa a transcrição que fica pronta aqui.
 */
async function handleAudioUpload() {
    const btnUpload = document.getElementById('btn-upload');
    const labelOriginal = btnUpload.textContent;
    let iniciou = false;

    try {
        const audioBlob = appState.audioRecorder.getAudioBlob();
        if (!audioBlob) {
            throw new Error('Nenhum áudio gravado');
        }

        // Consentimento LGPD para transcrição por IA (o Gerar pede o de estruturação SOAP)
        if (!(await ensureAIConsents(['transcricao_ia']))) {
            return;
        }

        btnUpload.disabled = true;
        iniciou = true;

        // 1) Upload (pulado se esta gravação já foi enviada)
        if (!appState.uploadedAudioId) {
            btnUpload.textContent = 'Enviando...';
            showToast('Enviando áudio...', 'info');

            const formData = new FormData();
            formData.append('file', audioBlob, 'audio.webm');
            formData.append('environment', appState.selectedEnvironment);
            formData.append('specialty', appState.selectedSpecialty);

            const response = await apiRequest('/audios/upload', 'POST', formData, true);
            appState.uploadedAudioId = response.id;
            showToast('✅ Áudio enviado com sucesso!', 'success');
        }

        // 2) Transcrição (pulada se já pronta; "already transcribed" conta como sucesso)
        btnUpload.textContent = 'Transcrevendo...';
        showToast('Transcrevendo áudio...', 'info');
        await ensureTranscribed(appState.uploadedAudioId);
        showToast('✅ Áudio transcrito!', 'success');

        // Ir para próximo passo
        goToStep('patient');
    } catch (error) {
        console.error('Erro ao enviar/transcrever áudio:', error);
        showToast('Erro ao enviar/transcrever áudio: ' + error.message, 'error');
    } finally {
        if (iniciou) {
            btnUpload.disabled = false;
            btnUpload.textContent = labelOriginal;
        }
    }
}

/**
 * Executa fn(); se o backend responder 403 CONSENT_REQUIRED, abre o fluxo de
 * consentimento da finalidade exigida e repete UMA vez. Se o usuário recusar,
 * relança o erro (o chamador mostra o aviso). Não desloga.
 */
async function withConsentRetry(fn) {
    try {
        return await fn();
    } catch (error) {
        if (!error || error.code !== 'CONSENT_REQUIRED' || typeof consentManager === 'undefined') {
            throw error;
        }
        const purpose = error.detail && error.detail.purpose;
        if (!purpose) throw error;

        // Força recarregar o estado do servidor (o cache local pode estar desatualizado)
        consentManager.initialized = false;
        if (!(await consentManager.checkConsent(purpose))) throw error;
        return await fn();
    }
}

/**
 * O backend responde 400 "Audio already transcribed" quando o áudio já está
 * TRANSCRIBED, PROCESSING ou COMPLETED (POST /audios/{id}/transcribe).
 */
function isAlreadyTranscribedError(error) {
    return !!error && error.status === 400 &&
        typeof error.message === 'string' && /already transcribed/i.test(error.message);
}

/**
 * Espera a transcrição ficar pronta (GET /audios/{id}). No modo assíncrono do backend
 * (fila Celery) o POST /transcribe só enfileira (status "processing").
 * Resolve com o áudio; lança erro se a transcrição falhou ou excedeu o tempo.
 */
async function waitForTranscription(audioId, { maxAttempts = 60 } = {}) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const audio = await apiRequest(`/audios/${audioId}`, 'GET');
        if (audio.status === 'transcribed' || audio.status === 'completed') return audio;
        if (audio.status === 'failed' || audio.status === 'deleted') {
            throw new Error('A transcrição do áudio falhou. Grave ou envie o áudio novamente.');
        }
        await new Promise((resolve) => setTimeout(resolve, appState.transcriptionPollMs));
    }
    throw new Error('A transcrição está demorando mais que o esperado. Tente novamente em instantes.');
}

/**
 * Garante que o áudio está transcrito, de forma IDEMPOTENTE:
 *  - já transcrito nesta sessão (appState.transcribedAudioId) → pula o POST /transcribe;
 *  - 400 "Audio already transcribed" → trata como sucesso e reaproveita a transcrição;
 *  - qualquer outro erro → relançado.
 * O estado é gravado em appState.transcribedAudioId assim que a transcrição está pronta.
 * É chamada SOMENTE pelo passo 2 (handleAudioUpload); o "Gerar Nota SOAP" nunca transcreve.
 */
async function ensureTranscribed(audioId) {
    if (appState.transcribedAudioId === audioId) return;

    let ready = false;
    try {
        const transcription = await apiRequest(`/audios/${audioId}/transcribe`, 'POST');
        appState.audioRecorder.renderTranscriptionDisclaimer(transcription);
        ready = transcription && (transcription.status === 'transcribed' || transcription.status === 'completed');
    } catch (error) {
        if (!isAlreadyTranscribedError(error)) throw error;
        // Já transcrito (ou em processamento): reaproveita. O aviso de IA exibido na
        // primeira transcrição continua na tela (não é limpo aqui).
    }

    if (!ready) await waitForTranscription(audioId);
    appState.transcribedAudioId = audioId;
}

/**
 * Gera nota SOAP. NÃO transcreve: a transcrição já foi feita no passo 2
 * (handleAudioUpload) e é reaproveitada pelo backend a partir do audio_id.
 *
 * Ordem das chamadas que o clique dispara (único listener: setupEventListeners):
 *  1. valida o formulário e se o áudio do passo 2 já está transcrito (sem rede)
 *  2. ensureAIConsents(['estruturacao_soap']) → GET /consent/* (modal se faltar)
 *  3. VaultSession.ensureUnlocked()           → GET /auth/vault/status (+ POST /auth/vault/setup);
 *                                               modal do PIN
 *  4. POST /notes/ com X-Vault-Pin            → VaultSession.run repete SÓ esta chamada se o PIN
 *                                               for inválido/ausente; withConsentRetry se faltar
 *                                               consentimento
 */
async function handleGenerateSOAP() {
    try {
        const patientName = document.getElementById('patient-name').value;
        const patientAge = document.getElementById('patient-age').value;
        const patientGender = document.getElementById('patient-gender').value;
        const chiefComplaint = document.getElementById('chief-complaint').value;

        if (!patientName) {
            showToast('Por favor, informe o nome do paciente', 'warning');
            return;
        }

        // A transcrição pertence ao passo 2. Se por algum motivo não estiver pronta,
        // orienta o usuário em vez de transcrever aqui.
        if (!appState.uploadedAudioId || appState.transcribedAudioId !== appState.uploadedAudioId) {
            showToast('O áudio ainda não foi transcrito. Volte à gravação e use "Enviar para Transcrição".', 'warning');
            return;
        }

        // Consentimento LGPD para estruturação SOAP por IA (a transcrição foi consentida no passo 2)
        if (!(await ensureAIConsents(['estruturacao_soap']))) {
            return;
        }

        // Cofre (PIN): desbloqueia/cria o cofre. O PIN fica só em memória (js/vault.js).
        if (!(await VaultSession.ensureUnlocked())) {
            showToast('O PIN do cofre é necessário para gerar a nota.', 'warning');
            return;
        }

        // Mostrar indicador de processamento
        setDisplay('processing-status', 'block');
        setButtonDisabled('btn-generate-soap', true);

        const noteData = {
            audio_id: appState.uploadedAudioId,
            patient_name: patientName,
            patient_age: patientAge ? parseInt(patientAge) : null,
            patient_gender: patientGender || null,
            chief_complaint: chiefComplaint || null,
            // Referencial dos diagnósticos escolhido para ESTA nota (o servidor valida)
            referencial: (document.getElementById('referencial') || {}).value || REFERENCIAL_PADRAO
        };

        // 403 VAULT_* → VaultSession pede/cria o PIN e repete; 403 CONSENT_REQUIRED →
        // abre o consentimento e repete. Nenhum dos dois desloga (só 401 desloga).
        const response = await withConsentRetry(() =>
            VaultSession.run((pin) =>
                apiRequest('/notes/', 'POST', noteData, false, { 'X-Vault-Pin': pin })
            )
        );
        appState.currentNoteId = response.id;

        showToast('✅ Nota SOAP gerada com sucesso!', 'success');

        // Processar e exibir resultado
        const soapData = {
            soap: {
                subjetivo: response.subjective,
                objetivo: response.objective,
                avaliacao: response.assessment,
                plano: response.plan
            },
            sistemas_nao_abordados: response.sistemas_nao_abordados || [],
            diagnosticos_nanda: response.nanda_diagnoses || [],
            referencial: response.referencial || noteData.referencial,
            // Resposta completa: o soapGenerator extrai disclaimer, rodape_legal,
            // ai_metadata e requer_validacao
            compliance: response
        };

        soapGenerator.displaySOAPResult(soapData);
        
        // Ir para step final
        goToStep('soap');
    } catch (error) {
        if (error && error.name === 'VaultCancelledError') {
            showToast('Geração cancelada: o PIN do cofre é necessário.', 'warning');
            return;
        }
        if (error && error.code === 'CONSENT_REQUIRED') {
            showToast('Consentimento necessário para gerar a nota. Revise em Privacidade.', 'warning');
            return;
        }
        if (error && /^REFERENCIAL_/.test(error.code || '')) {
            // Licença/habilitação mudou desde que a tela carregou: atualiza o seletor
            showToast(error.message || 'Referencial indisponível. Escolha outro e tente novamente.', 'warning');
            await loadReferenciais();
            return;
        }
        console.error('Erro ao gerar SOAP:', error);
        showToast('Erro ao gerar nota SOAP: ' + error.message, 'error');
    } finally {
        setDisplay('processing-status', 'none');
        setButtonDisabled('btn-generate-soap', false);
    }
}

/**
 * Carrega histórico de notas
 */
async function loadNotesHistory() {
    const container = document.getElementById('notes-history');
    container.innerHTML = '<p class="loading">Carregando histórico...</p>';

    try {
        const response = await apiRequest('/notes/', 'GET');
        const notes = response.notes || [];

        if (notes.length === 0) {
            container.innerHTML = '<p class="text-center" style="color: var(--text-medium); padding: 2rem;">Nenhuma nota criada ainda.</p>';
            return;
        }

        container.innerHTML = notes.map(note => `
            <div class="note-card" onclick="viewNote(${note.id})">
                <div class="note-header">
                    <span class="note-date">${new Date(note.created_at).toLocaleString('pt-BR')}</span>
                    <span class="note-status ${note.status}">${note.status}</span>
                </div>
                <h3 class="note-patient">${note.patient_name}</h3>
                <div class="note-context">
                    ${note.environment || 'Sem ambiente'} • ${note.specialty || 'Sem especialidade'}
                </div>
            </div>
        `).join('');
    } catch (error) {
        console.error('Erro ao carregar histórico:', error);
        container.innerHTML = '<p class="text-center" style="color: var(--danger-color);">Erro ao carregar histórico.</p>';
    }
}

/**
 * Visualiza uma nota do histórico
 */
function viewNote(noteId) {
    showToast('Funcionalidade de visualização em desenvolvimento', 'info');
    // TODO: Implementar visualização completa de nota
}

/**
 * Reseta para criar nova nota
 */
function resetToNewNote() {
    // Limpar estado
    appState.currentStep = 'context';
    appState.uploadedAudioId = null;
    appState.transcribedAudioId = null;
    appState.currentNoteId = null;

    // Limpar formulários
    document.getElementById('environment').value = '';
    document.getElementById('specialty').value = '';
    document.getElementById('specialty').disabled = true;
    document.getElementById('patient-name').value = '';
    document.getElementById('patient-age').value = '';
    document.getElementById('patient-gender').value = '';
    document.getElementById('chief-complaint').value = '';

    // Limpar áudio
    if (appState.audioRecorder) {
        appState.audioRecorder.reset();
    }
    document.getElementById('audio-preview').style.display = 'none';
    updateRecordingUI('idle');

    // Limpar SOAP
    soapGenerator.reset();

    // Voltar ao primeiro step
    goToStep('context');

    showToast('Pronto para nova nota', 'success');
}

/**
 * Logout
 */
function logout() {
    VaultSession.clear(); // PIN do cofre só existe em memória: apaga no logout
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    window.location.href = '/login.html';
}

/**
 * Exibe toast notification
 */
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icons = {
        success: '✅',
        error: '❌',
        warning: '⚠️',
        info: 'ℹ️'
    };

    toast.innerHTML = `
        <span class="toast-icon">${icons[type]}</span>
        <span class="toast-message">${message}</span>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}
