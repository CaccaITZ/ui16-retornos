/*
 * Ui16 Video Trigger — módulo Holyrics
 *
 * Derivado da estrutura de gatilhos e integração Soundcraft do módulo
 * "PC unMute Holyrics+" de @prcris (Holyrics JSCommunity, MIT).
 * Cópia original preservada em holyrics-module/reference/.
 *
 * Comportamento:
 * - Somente vídeos cujo nome começa com "#".
 * - Mute Group 01 + canais 1, 2 e 5–12 dos AUX 1, 2 e 3.
 * - Libera os mutes 8 segundos antes do fim.
 * - Restaura somente os mutes que este módulo ativou.
 * - Preserva os demais bits do mgmask.
 * - Reaplica mute se um alvo alterado for desmutado durante o vídeo.
 *
 * Requer Holyrics 2.29+ e integração Soundcraft configurada em Receptores.
 */
//#import soundcraft

var ui16VT_ID = 'ui16_video_trigger';
var ui16VT_UID = ui16VT_ID;
var ui16VT_CHANNELS = [1, 2, 5, 6, 7, 8, 9, 10, 11, 12];
var ui16VT_BUSES = [1, 2, 3];
var ui16VT_END_MS = 8000;
var ui16VT_LOOP_MS = 250;
var ui16VT_MG_BIT = 1; // Mute Group 01 = bit 0 da mgmask
var ui16VT_module = null;
var ui16VT_session = null;
var ui16VT_serial = 0;
var ui16VT_lastError = '';

function ui16VT_log(message, args) {
    try {
        h.log(ui16VT_UID, message, args || []);
    } catch (e) {}
}

function ui16VT_errorText(error) {
    return error && error.message ? error.message : String(error);
}

function ui16VT_info() {
    return {
        id: ui16VT_ID,
        name: 'Ui16 Video Trigger',
        description:
            'Automação de mute para Soundcraft Ui16 durante vídeos do Holyrics.<br><br>' +
            '<b>Alvos:</b> Mute Group 01 e canais 1, 2 e 5–12 dos AUX 1, 2 e 3.<br>' +
            '<b>Ativação:</b> somente vídeos cujo nome começa com #.<br>' +
            '<b>Liberação:</b> 8 segundos antes do término; ao parar/trocar o vídeo, libera imediatamente.<br>' +
            '<b>Segurança:</b> restaura apenas os mutes ativados pelo módulo e preserva os demais grupos.',
        min_version: '2.29.0'
    };
}

function info() {
    return ui16VT_info();
}

function settings() {
    return [
        {
            type: 'title',
            label: 'Soundcraft Ui16'
        },
        {
            id: 'digital_mixer_id',
            name: 'Receptor da Soundcraft Ui16',
            description: 'Selecione o receptor Soundcraft já configurado no Holyrics.',
            type: 'receiver',
            receiver: 'soundcraft'
        }
    ];
}

function ui16VT_receiverID() {
    var s = ui16VT_module && ui16VT_module.settings ? ui16VT_module.settings : {};
    return s.digital_mixer_id;
}

function ui16VT_validate() {
    var receiverID = ui16VT_receiverID();
    if (!receiverID) throw 'Selecione o receptor da Soundcraft Ui16 nas configurações do módulo.';
    if (!jsc.soundcraft || typeof jsc.soundcraft.conn !== 'function') {
        throw 'A integração jsc.soundcraft não está carregada.';
    }
    var info = h.getReceiverInfo(receiverID);
    if (!info) throw 'Receptor Soundcraft não encontrado: ' + receiverID;
    if (String(info.type || '').toLowerCase() !== 'soundcraft') {
        throw 'O receptor selecionado não é do tipo Soundcraft.';
    }
    return receiverID;
}

function ui16VT_target(receiverID, bus, channel) {
    return jsc.soundcraft.conn(receiverID).aux(bus).input(channel);
}

function ui16VT_patchSoundcraftStateCache() {
    if (!jsc.soundcraft || typeof jsc.soundcraft.saveStateFromMessage !== 'function') {
        throw 'A integração soundcraft.js não disponibiliza saveStateFromMessage.';
    }
    var current = jsc.soundcraft.saveStateFromMessage;
    if (current.ui16VT_mgmask_patch === true) return;

    var wrapped = function(ws, msg) {
        current(ws, msg);
        var rows = String(msg || '').split('\n');
        for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            var index = row.indexOf('SETD^mgmask^');
            if (index < 0) continue;
            var value = parseInt(row.substring(index + 12).split('^')[0], 10);
            if (!isNaN(value) && ws && typeof ws.put === 'function') {
                ws.put('SETD^mgmask', value);
            }
        }
    };
    wrapped.ui16VT_mgmask_patch = true;
    jsc.soundcraft.saveStateFromMessage = wrapped;
}

function ui16VT_readMask(receiverID) {
    var value = jsc.soundcraft.getSettings(receiverID, 'SETD^mgmask');
    if (value === null || value === undefined || value === '') {
        throw 'A Ui16 não retornou o estado da máscara dos Mute Groups (mgmask).';
    }
    var mask = parseInt(value, 10);
    if (isNaN(mask) || mask < 0) throw 'Estado inválido de mgmask: ' + value;
    return mask;
}

function ui16VT_writeMask(receiverID, mask) {
    var result = jsc.soundcraft.request(receiverID, 'SETD^mgmask^' + mask);
    if (result === false) throw 'A Ui16 não confirmou a alteração do Mute Group 01.';
}

function ui16VT_isGroupMuted(receiverID) {
    return (ui16VT_readMask(receiverID) & ui16VT_MG_BIT) !== 0;
}

function ui16VT_setGroupMuted(receiverID, muted) {
    var mask = ui16VT_readMask(receiverID);
    var next = muted ? (mask | ui16VT_MG_BIT) : (mask & ~ui16VT_MG_BIT);
    if (next !== mask) ui16VT_writeMask(receiverID, next);
}

function ui16VT_mediaLabel(obj) {
    obj = obj || {};
    var value = obj.name || obj.file_name || obj.title || obj.file_fullname ||
        obj.file_relative_path || obj.file_path || obj.path || obj.file || obj.id || '';
    value = String(value).replace(/\\/g, '/');
    var slash = value.lastIndexOf('/');
    return slash >= 0 ? value.substring(slash + 1) : value;
}

function ui16VT_mediaKey(obj) {
    obj = obj || {};
    var value = obj.file_fullname || obj.file_relative_path || obj.file_path ||
        obj.path || obj.file || obj.file_name || obj.name || obj.id || obj.title || '';
    return String(value).replace(/\\/g, '/').replace(/\/+/g, '/').trim().toLowerCase();
}

function ui16VT_normalizeName(value) {
    value = String(value || '').replace(/\\/g, '/').replace(/\/+/g, '/').trim().toLowerCase();
    var slash = value.lastIndexOf('/');
    return slash >= 0 ? value.substring(slash + 1) : value;
}

function ui16VT_sameMedia(session, player) {
    if (!session || !player) return false;
    var actual = [];
    var expected = [session.label, session.key];
    try { actual.push(player.getMediaName()); } catch (e) {}
    try { actual.push(player.getMedia()); } catch (e) {}
    for (var i = 0; i < actual.length; i++) {
        for (var j = 0; j < expected.length; j++) {
            if (expected[j] && ui16VT_normalizeName(actual[i]) === ui16VT_normalizeName(expected[j])) return true;
        }
    }
    return false;
}

function ui16VT_release(session, reason) {
    session = session || ui16VT_session;
    if (!session || !session.muted) {
        if (session) session.released = true;
        return true;
    }

    var receiverID = session.receiverID;
    var failures = [];

    // Devolve somente canais que estavam desmutados antes do vídeo e que
    // continuam mutados agora. Estados que já eram mute permanecem intocados.
    for (var i = 0; i < session.changedChannels.length; i++) {
        var entry = session.changedChannels[i];
        try {
            var target = ui16VT_target(receiverID, entry.bus, entry.channel);
            if (target.isMute() === true) {
                target.unmute();
            }
        } catch (e) {
            failures.push('AUX ' + entry.bus + ' canal ' + entry.channel + ': ' + ui16VT_errorText(e));
        }
    }

    if (session.groupChanged) {
        try {
            ui16VT_setGroupMuted(receiverID, false);
        } catch (e) {
            failures.push('Mute Group 01: ' + ui16VT_errorText(e));
        }
    }

    if (failures.length) {
        ui16VT_lastError = failures.join(' | ');
        ui16VT_log('Falha ao devolver todos os mutes ({}): {}', [reason || 'liberação', ui16VT_lastError]);
        return false;
    }

    session.muted = false;
    session.released = true;
    session.changedChannels = [];
    session.groupChanged = false;
    ui16VT_lastError = '';
    ui16VT_log('Mutes devolvidos: {}. Somente os estados alterados pelo módulo foram restaurados.', [reason || 'fim do vídeo']);
    return true;
}

function ui16VT_engage(session) {
    if (!session || session.muted || session.released) return true;

    var receiverID = session.receiverID;
    var changed = [];
    var groupChanged = false;

    try {
        // Primeiro lê os estados e só altera os canais que estavam liberados.
        for (var b = 0; b < ui16VT_BUSES.length; b++) {
            var bus = ui16VT_BUSES[b];
            for (var c = 0; c < ui16VT_CHANNELS.length; c++) {
                var channel = ui16VT_CHANNELS[c];
                var target = ui16VT_target(receiverID, bus, channel);
                var state = target.isMute();
                if (state !== true && state !== false) {
                    throw 'Estado de mute inválido no AUX ' + bus + ', canal ' + channel + '.';
                }
                if (state === false) {
                    target.mute();
                    changed.push({bus: bus, channel: channel});
                }
            }
        }

        // O grupo é alterado por mgmask, preservando todos os outros grupos.
        if (!ui16VT_isGroupMuted(receiverID)) {
            ui16VT_setGroupMuted(receiverID, true);
            groupChanged = true;
        }

        session.changedChannels = changed;
        session.groupChanged = groupChanged;
        session.muted = true;
        session.released = false;
        ui16VT_log('Vídeo {}: mute aplicado ao Mute Group 01 e aos 30 envios AUX.', [session.label]);
        return true;
    } catch (e) {
        // Rollback parcial: devolve somente os alvos que este início conseguiu mutar.
        session.changedChannels = changed;
        session.groupChanged = groupChanged;
        session.muted = true;
        var rolledBack = ui16VT_release(session, 'rollback após falha ao aplicar mute');
        if (!rolledBack) {
            ui16VT_log('ATENÇÃO: rollback parcial; verificar a mesa. {}', [ui16VT_lastError]);
        }
        ui16VT_log('Não foi possível aplicar o mute completo: {}', [ui16VT_errorText(e)]);
        return false;
    }
}

function ui16VT_reconcile(session) {
    if (!session || !session.muted) return;
    var receiverID = session.receiverID;

    // Mantém os alvos originalmente liberados sob controle durante o vídeo.
    for (var i = 0; i < session.changedChannels.length; i++) {
        var entry = session.changedChannels[i];
        try {
            var target = ui16VT_target(receiverID, entry.bus, entry.channel);
            if (target.isMute() === false) target.mute();
        } catch (e) {
            ui16VT_log('Não foi possível reconciliar AUX {} canal {}: {}', [
                entry.bus, entry.channel, ui16VT_errorText(e)
            ]);
        }
    }

    if (session.groupChanged) {
        try {
            if (!ui16VT_isGroupMuted(receiverID)) ui16VT_setGroupMuted(receiverID, true);
        } catch (e) {
            ui16VT_log('Não foi possível reconciliar o Mute Group 01: {}', [ui16VT_errorText(e)]);
        }
    }
}

function ui16VT_onDisplaying(obj) {
    var label = ui16VT_mediaLabel(obj);
    var key = ui16VT_mediaKey(obj);
    if (label.charAt(0) !== '#') {
        if (ui16VT_session && ui16VT_session.muted) {
            if (ui16VT_release(ui16VT_session, 'início de vídeo sem #')) ui16VT_session = null;
        } else {
            ui16VT_session = null;
        }
        ui16VT_serial++;
        ui16VT_log('Vídeo ignorado (nome sem #): {}', [label]);
        return;
    }

    // Vídeos marcados consecutivos mantêm o mute já aplicado, sem uma janela
    // de áudio entre um vídeo e outro.
    if (ui16VT_session && ui16VT_session.muted) {
        ui16VT_session.key = key;
        ui16VT_session.label = label;
        ui16VT_session.startedAt = new Date().getTime();
        ui16VT_session.released = false;
        ui16VT_serial++;
        ui16VT_log('Vídeo marcado seguinte: mute mantido; mídia={}', [label]);
        return;
    }

    ui16VT_serial++;
    var receiverID;
    try {
        receiverID = ui16VT_validate();
    } catch (e) {
        ui16VT_log('Configuração inválida: {}', [ui16VT_errorText(e)]);
        ui16VT_session = null;
        return;
    }

    ui16VT_session = {
        serial: ui16VT_serial,
        key: key,
        label: label,
        receiverID: receiverID,
        startedAt: new Date().getTime(),
        muted: false,
        released: false,
        changedChannels: [],
        groupChanged: false
    };

    // Se o gatilho chegar já nos últimos 8 segundos, não cria um mute breve.
    try {
        var player = h.getPlayer();
        if (player && ui16VT_sameMedia(ui16VT_session, player)) {
            var duration = Number(player.getDuration());
            var current = Number(player.getCurrentTime());
            if (isFinite(duration) && duration > 0 && isFinite(current) && current >= 0 && duration - current <= ui16VT_END_MS) {
                ui16VT_session.released = true;
                ui16VT_log('Vídeo {} já está nos últimos 8 segundos; mute não aplicado.', [label]);
                return;
            }
        }
    } catch (e) {}

    ui16VT_engage(ui16VT_session);
}

function ui16VT_onClosing(obj) {
    if (!ui16VT_session) return;
    var key = ui16VT_mediaKey(obj);
    var label = ui16VT_mediaLabel(obj);
    // O fechamento atrasado de um vídeo anterior não pode liberar o próximo.
    if (key && ui16VT_session.key && key !== ui16VT_session.key) return;
    if (!key && label && ui16VT_session.label && ui16VT_normalizeName(label) !== ui16VT_normalizeName(ui16VT_session.label)) return;
    if (ui16VT_release(ui16VT_session, 'evento closing do Holyrics')) {
        ui16VT_session = null;
    }
    ui16VT_serial++;
}

function ui16VT_loop() {
    var session = ui16VT_session;
    if (!session) return;

    try {
        var player = h.getPlayer();
        var playing = player && player.isPlaying();
        if (!playing) {
            if (ui16VT_release(session, 'player parado')) {
                if (ui16VT_session === session) ui16VT_session = null;
            }
            return;
        }

        // Se a mídia atual mudou sem um evento closing correspondente,
        // não mantém o PA/retornos mutados por engano.
        if (!ui16VT_sameMedia(session, player)) {
            var age = new Date().getTime() - session.startedAt;
            if (age > 2500) {
                if (ui16VT_release(session, 'mídia atual diferente')) {
                    if (ui16VT_session === session) ui16VT_session = null;
                }
            }
            return;
        }

        var duration = Number(player.getDuration());
        var current = Number(player.getCurrentTime());
        if (isFinite(duration) && duration > 0 && isFinite(current) && current >= 0) {
            var remaining = duration - current;
            if (remaining <= ui16VT_END_MS) {
                if (session.muted) ui16VT_release(session, 'últimos 8 segundos');
                session.released = true;
                return;
            }
        }

        if (session.muted) ui16VT_reconcile(session);
    } catch (e) {
        // Em falha temporária de leitura/integração, não envia unmute cego.
        // O próximo loop tenta novamente e o evento closing também libera.
        var message = ui16VT_errorText(e);
        if (message !== ui16VT_lastError) {
            ui16VT_lastError = message;
            ui16VT_log('Falha temporária no monitoramento: {}', [message]);
        }
    }
}

function loops(module) {
    return [
        {
            name: 'Ui16 Video Trigger monitor',
            delay: ui16VT_LOOP_MS,
            action: function() {
                ui16VT_loop();
            }
        }
    ];
}

function triggers(module) {
    return [
        {
            id: 'ui16_video_trigger_displaying',
            when: 'displaying',
            item: 'any_video',
            action: function(obj) {
                ui16VT_onDisplaying(obj || {});
            }
        },
        {
            id: 'ui16_video_trigger_closing',
            when: 'closing',
            item: 'any_video',
            action: function(obj) {
                ui16VT_onClosing(obj || {});
            }
        }
    ];
}

function startup(module) {
    ui16VT_module = module;
    try { ui16VT_patchSoundcraftStateCache(); }
    catch (e) { ui16VT_log('Não foi possível preparar leitura de mgmask: {}', [ui16VT_errorText(e)]); }
    ui16VT_UID = ui16VT_ID + (module && module.id ? module.id : '');
    ui16VT_session = null;
    ui16VT_serial = 0;
    ui16VT_lastError = '';
    ui16VT_log('Ui16 Video Trigger iniciado. Liberação antecipada: {} ms.', [ui16VT_END_MS]);
}

function shutdown(module) {
    if (ui16VT_session && ui16VT_session.muted) {
        ui16VT_release(ui16VT_session, 'encerramento do Holyrics');
    }
    ui16VT_session = null;
}
