'use strict';
// The words Play Nice looks for in sites' own players, in every language it
// speaks: what each pattern must find, and (as important) what it must not.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../../extension/lib/sitetext.js');

function check(name, yes, no) {
  test(`${name}: matches`, () => {
    for (const s of yes) assert.ok(T[name].test(s), `should match: ${JSON.stringify(s)}`);
  });
  test(`${name}: doesn't match`, () => {
    for (const s of no) assert.ok(!T[name].test(s), `should not match: ${JSON.stringify(s)}`);
  });
}

check('UNMUTE_LABEL', [
  // en (unchanged)
  'Unmute (m)', 'Audio is muted', 'Muted', 'Sound off', 'Turn on sound', 'Audio off',
  // es
  'Activar sonido (m)', 'Reactivar el sonido', 'Dejar de silenciar', 'El vídeo está silenciado', 'Sonido desactivado',
  // pt
  'Ativar som (m)', 'Reativar o som', 'Desativar mudo', 'Som desativado', 'O áudio está silenciado',
  // fr
  'Réactiver le son (m)', 'Activer le son', 'Rétablir le son', 'Son coupé', 'La vidéo est en sourdine',
  // de
  'Stummschaltung aufheben (m)', 'Ton einschalten', 'Ton aktivieren', 'Audio ist stummgeschaltet',
  // ja
  'ミュート解除（m）', 'ミュートを解除', 'ミュート中', '音声をオン',
  // zh
  '取消静音 (m)', '解除静音', '已静音', '打开声音',
  // fi
  'Poista mykistys (m)', 'Video on mykistetty', 'Kytke ääni päälle',
  // ro
  'Activează sunetul (m)', 'Reactivează sunetul', 'Sunetul este dezactivat',
], [
  // What the button says while the sound is on: pressing it would mute.
  'Mute (m)', 'Mute', 'Volume',
  'Silenciar (m)', 'Silenciar', 'Desactivar sonido',
  'Desativar som (m)', 'Ativar mudo', 'Mudo',
  'Couper le son (m)', 'Désactiver le son', 'Mettre en sourdine',
  'Stummschalten (m)', 'Ton aus', 'Lautstärke',
  'ミュート（m）', 'ミュート', '音量',
  '静音 (m)', '静音', '音量',
  'Mykistä (m)', 'Äänenvoimakkuus',
  'Dezactivează sunetul (m)', 'Volum',
]);

check('LIVE_TEXT', [
  'LIVE', '• LIVE', ' Live ',
  'EN DIRECTO', 'En vivo', '• AO VIVO', 'EN DIRECT', 'SUORA', 'ÎN DIRECT', 'ライブ', 'ライブ配信中', '直播', '● 直播中',
], [
  'Live chat', 'Go live', 'LIVE NOW: news', 'En directo desde Madrid', 'Ao vivo agora no canal', 'Suora lähetys alkaa pian', '直播回放',
]);

check('PLAY_LABEL', [
  'Play', 'Play video', 'Play (k)',
  'Reproducir', 'Reproducir (k)', 'Reproducir vídeo', 'Reproduzir', 'Reproduzir o vídeo', 'Lire', 'Lire la vidéo', 'Lire (k)',
  'Wiedergeben (k)', 'Abspielen', 'Video abspielen', 'Toista', 'Toista video', 'Redare', 'Redă (k)', '再生（k）', '再生', '播放 (k)', '播放',
], [
  'Playback speed', 'Playlist', 'Player',
  'Velocidad de reproducción', 'Lista de reproducción', 'Velocidade de reprodução', 'Lire la suite', 'Wiedergabegeschwindigkeit',
  'Toistonopeus', 'Viteza de redare', '再生速度', '播放速度', '播放列表',
]);

check('UP_NEXT_TEXT', [
  'Up next', 'More videos', 'Next video in 5',
  'A continuación', 'Siguiente vídeo en 5', 'Más vídeos', 'A seguir', 'Próximo vídeo em 5', 'Mais vídeos',
  'À suivre', 'Vidéo suivante dans 5', 'Plus de vidéos', 'Als Nächstes', 'Nächstes Video in 5', 'Weitere Videos',
  '次は', '次の動画', '関連動画', '接下来播放', '更多视频', 'Seuraavaksi', 'Seuraava video 5 s', 'Lisää videoita',
  'Urmează', 'Videoclipul următor în 5', 'Mai multe videoclipuri',
], [
  // Caption lines that start with the same words.
  'A continuación vamos a ver', 'A seguir, o presidente disse', 'À suivre de près', 'Als nächstes kommt der Winter',
  '次はどこに行こうか', 'Seuraavaksi menemme kotiin', 'Urmează să vedem', 'Siguiente', 'Próximo',
]);

check('CANCEL_NEXT', [
  'Close', 'Cancel', 'Cancel autoplay', 'Up next | Close',
  'Cerrar', 'Cancelar', 'Fechar', 'Annuler', 'Fermer', 'Schließen', 'Abbrechen', 'Sulje', 'Peruuta', 'Închide', 'Anulează',
  '閉じる', 'キャンセル', '关闭', '取消自动播放',
], [
  'Closed captions', 'Fermeture', 'Cancelación', '取消静音', 'Subtítulos', 'Untertitel',
]);

check('AD_TEXT', [
  'Ad', 'Ad · 0:15', 'Ad: 0:15', 'Ad 1 of 2', 'Ad (1 of 2)', 'Advertisement', 'Sponsored', 'Skip ad', 'Skip Ad in 5', 'Your video will play after the ad',
  'Anuncio', 'Anuncio · 0:15', 'Publicidad', 'Omitir anuncio', 'Anúncio', 'Pular anúncio', 'Publicité', 'Pub', 'Ignorer l’annonce',
  'Werbung', 'Anzeige', 'Werbung überspringen', 'Mainos', 'Ohita mainos', 'Reclamă', 'Omite reclama', '広告', '広告をスキップ', '广告', '跳过广告',
], [
  // Caption lines and player text that start with the same words.
  'Ad lib', 'Ads are everywhere', 'Advertisement for the show ran yesterday', 'Add to queue', 'Address',
  'Anuncio del presidente hoy', 'Werbung ist überall', 'Mainoskatko alkaa', '0:00 / 0:24', 'en', 'Up next',
]);

check('THEATER_LABEL', [
  'Theater mode (t)', 'Theatre mode', 'Cinema mode',
  'Modo cine (t)', 'Modo teatro (t)', 'Modo cinema', 'Mode cinéma (t)', 'Kinomodus (t)', 'シアター モード (t)', '影院模式 (t)',
  'Teatteritila (t)', 'Modul cinema (t)', 'Salir del modo cine', 'Kinomodus beenden', 'Poistu teatteritilasta',
  'Expanded view', 'Exit expanded view', 'theatre-mode-toggle-button',
], [
  'Full screen', 'Pantalla completa', 'Tela cheia', 'Plein écran', 'Vollbild', '全画面', '全屏', 'Koko näyttö', 'Ecran complet',
]);

check('THEATER_ON_LABEL', [
  'Exit theater mode', 'Default view (t)', 'Exit expanded view', 'Exit expanded view | theatre-mode-toggle-button',
  'Salir del modo cine', 'Vista predeterminada (t)', 'Sair do modo cinema', 'Visualização padrão (t)', 'Quitter le mode cinéma',
  'Affichage par défaut (t)', 'Kinomodus beenden', 'Standardansicht (t)', 'シアター モードを終了', 'デフォルト表示 (t)',
  '退出影院模式', '默认视图 (t)', 'Poistu teatteritilasta', 'Oletusnäkymä (t)', 'Ieși din modul cinema', 'Vizualizare prestabilită (t)',
], [
  'Theater mode (t)', 'Modo cine (t)', 'Modo cinema', 'Mode cinéma (t)', 'Kinomodus (t)', 'シアター モード (t)', '影院模式 (t)',
  'Teatteritila (t)', 'Modul cinema (t)', 'Expanded view | theatre-mode-toggle-button',
]);

check('HIDE_CHAT_LABEL', [
  'Hide chat', 'Close live chat', 'Collapse chat',
  'Ocultar chat', 'Cerrar el chat en directo', 'Fechar chat', 'Recolher o chat ao vivo', 'Masquer le chat', 'Fermer le chat en direct',
  'Chat ausblenden', 'Live-Chat schließen', 'チャットを非表示', 'ライブチャットを閉じる', '隐藏聊天', '关闭聊天室', 'Piilota chat',
  'Sulje livechat', 'Ascunde chatul', 'Închide chatul live',
], [
  'Show chat', 'Mostrar chat', 'Abrir chat', 'Afficher le chat', 'Chat anzeigen', 'チャットを表示', '显示聊天', 'Näytä chat', 'Afișează chatul',
  'Chat settings', 'Ajustes del chat',
]);

check('THEME_DARK_LABEL', [
  'Dark', 'Dark mode', 'Dark theme', 'Switch to dark theme', 'Toggle dark mode', 'Night mode',
  'Modo oscuro', 'Mode sombre', 'Dunkelmodus', 'Tumma teema', 'Mod întunecat', 'ダークモード', '深色模式',
], [
  'Light', 'Darken', 'Dark Souls review', 'Dark web explained', 'Modo claro',
]);

check('THEME_LIGHT_LABEL', [
  'Light', 'Light mode', 'Switch to light theme', 'Day mode', 'Modo claro', 'Mode clair', 'ライトモード', '浅色模式',
], [
  'Dark', 'Lights out', 'Lightning', 'Highlight',
]);

check('THEME_TOGGLE_LABEL', [
  'Toggle theme', 'Theme', 'Switch theme', 'Change color theme', 'Dark/light mode', 'Theme toggle', 'Cambiar tema', '切换主题',
], [
  'Change', 'Themes for sale', 'Settings',
]);
