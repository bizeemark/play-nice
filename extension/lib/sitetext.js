/**
 * Play Nice: words that sites' own players show, in the languages Play Nice
 * speaks (English, Spanish, Portuguese, French, German, Japanese, Chinese,
 * Finnish, Romanian). The content script reads them to find a player's
 * buttons and labels: its unmute and play buttons, its LIVE badge, an
 * "Up next" panel and the button that closes it, an ad label, theater view and live chat
 * buttons. Each pattern is used only through .test().
 *
 * The English patterns are as they always were. Other languages sit beside
 * them in a second pattern with Unicode-aware word edges (JavaScript's \b
 * only knows a–z, so "ääni" or "écran" would never start a word), and
 * Japanese and Chinese, written without spaces, match without edges.
 */
(function (root) {
  'use strict';

  // A word edge for any alphabet: no letter or digit just before / after.
  const S = '(?<![\\p{L}\\p{N}])';
  const E = '(?![\\p{L}\\p{N}])';
  const words = (list) => `${S}(?:${list.join('|')})${E}`;
  const intl = (source) => new RegExp(source, 'iu');

  /** Matches when the English pattern or the other languages' one does. */
  const either = (en, other) => ({ test: (s) => en.test(s) || other.test(s) });

  // "LIVE" or "• LIVE" as the whole text of something on or beside the video.
  const LIVE_TEXT = either(
    /^\s*[•●·]?\s*live\s*$/i,
    intl(`^\\s*[•●·]?\\s*(?:en directo|en vivo|directo|ao vivo|en direct|direct|suora|suorana|în direct|in direct|ライブ|ライブ配信中|配信中|直播|直播中)\\s*$`),
  );

  // Labels of a player's sound control while the video is muted: "Unmute"
  // (x.com, YouTube's "Unmute (m)"), "Audio is muted" (Instagram's icon), etc.
  // Never what it says while the sound is on ("Mute", "Silenciar",
  // "Stummschalten", "ミュート", "静音"…): Force unmute would press it and mute.
  const UNMUTE_LABEL = either(
    /\bunmute\b|\bis muted\b|\bmuted\b|\bsound (is )?off\b|\bturn on (the )?sound\b|\baudio off\b/i,
    intl([
      // es
      words(['activar (?:el )?sonido', 'reactivar (?:el )?sonido', 'dejar de silenciar', 'quitar (?:el )?silencio', 'silenciado', 'sonido desactivado']),
      // pt
      words(['ativar (?:o )?som', 'reativar (?:o )?som', 'desativar (?:o )?mudo', 'som desativado', 'silenciado', 'está mudo']),
      // fr
      words(['activer le son', 'réactiver le son', 'rétablir le son', 'son coupé', 'son désactivé', 'est en sourdine', 'désactiver la sourdine']),
      // de
      words(['stummschaltung aufheben', 'ton einschalten', 'ton aktivieren', 'stummgeschaltet']),
      // fi
      words(['poista mykistys', 'mykistetty', 'kytke ääni päälle', 'laita ääni päälle']),
      // ro
      words(['activează sunetul', 'reactivează sunetul', 'anulează dezactivarea sunetului', 'sunet dezactivat', 'sunetul este dezactivat']),
      // ja, zh
      'ミュート解除|ミュートを解除|ミュート中|ミュートされています|消音中|音声をオン|取消静音|解除静音|已静音|打开声音|开启声音',
    ].join('|')),
  );

  // One part of a play button's label, whole: "Play", "Play video", "Play (k)".
  const PLAY_LABEL = either(
    /^play( video)?( \(k\))?$/i,
    intl(`^(?:reproducir(?: (?:el )?v[ií]deo)?|reproduzir(?: (?:o )?v[ií]deo)?|lire(?: la vidéo)?|wiedergeben|abspielen|video abspielen|toista(?: video)?|redare|redă(?: videoclipul)?|再生|播放)(?: ?[(（]k[)）])?$`),
  );

  // A text on the player that starts an "Up next" / "More videos" panel. The
  // short ones must be the whole text: a caption line can start with them.
  const UP_NEXT_TEXT = either(
    /^\s*(up next|next up|more videos|playing next|coming up( next)?|next video|autoplay(ing)? next|related videos)\b/i,
    intl([
      `^\\s*(?:a continuación|a seguir|à suivre|als nächstes|seuraavaksi|urmează|次は)\\s*:?\\s*$`,
      `^\\s*${words([
        'siguiente v[ií]deo', 'v[ií]deo siguiente', 'más v[ií]deos', 'v[ií]deos relacionados',
        'próximo v[ií]deo', 'v[ií]deo seguinte', 'mais v[ií]deos',
        'vidéo suivante', 'prochaine vidéo', 'plus de vidéos', 'vidéos similaires',
        'nächstes video', 'weitere videos', 'ähnliche videos',
        'seuraava video', 'lisää videoita', 'liittyvät videot',
        'videoclipul următor', 'următorul videoclip', 'mai multe videoclipuri', 'videoclipuri similare',
      ])}`,
      '^\\s*(?:次の動画|関連動画|接下来播放|即将播放|下一个视频|更多视频|相关视频)',
    ].join('|')),
  );

  // The button that closes an "Up next" panel: a label part starting "Close",
  // "Cancel" or "Dismiss", or "Cancel autoplay". Not a bare 取消 (it starts
  // 取消静音, "Unmute").
  const CANCEL_NEXT = either(
    /(^|\| )(close|cancel|dismiss)\b|\bcancel (autoplay|up ?next)|\bstop autoplay/i,
    intl(`(?:^|\\| )(?:${words([
      'cerrar', 'cancelar', 'descartar', 'fechar', 'dispensar', 'fermer', 'annuler', 'ignorer',
      'schließen', 'abbrechen', 'verwerfen', 'sulje', 'peruuta', 'hylkää', 'închide', 'anulează', 'respinge',
    ])}|閉じる|キャンセル|关闭|取消自动播放|取消播放)`),
  );

  // An ad label the player shows while an ad plays in the video itself: the
  // whole text is "Ad", "Advertisement", "Ad · 0:15", "Ad 1 of 2", "Skip ad",
  // or "Your video will play after the ad". Never a caption line ("Ad lib…").
  const AD_TEXT = either(
    /^\s*(?:(?:ad|ads|advertisement|sponsored)(?:\s*[:·•|\-–]?\s*(?:\d+:\d\d|\(?\d+ of \d+\)?))?|skip(?: this)? ads?(?: in \d+)?|your video will (?:play|begin|resume)\b.*)\s*$/i,
    intl(`^\\s*(?:${words([
      'anuncio', 'publicidad', 'patrocinado', '(?:omitir|saltar) (?:el )?anuncio',
      'anúncio', 'publicidade', 'pular (?:o )?anúncio', 'ignorar anúncio',
      'annonce', 'publicité', 'pub', 'sponsorisé', 'ignorer (?:l[’\']|la )?(?:annonce|pub(?:licité)?)', 'passer (?:l[’\']|la )?(?:annonce|pub(?:licité)?)',
      'werbung', 'anzeige', 'gesponsert', 'werbung überspringen', 'anzeige überspringen',
      'mainos', 'sponsoroitu', 'ohita mainos',
      'reclamă', 'anunț', 'sponsorizat', 'omite reclama', 'treci peste reclamă',
    ])}(?:\\s*[:·•|\\-–]?\\s*\\d+:\\d\\d)?|広告|広告をスキップ|スポンサー|广告|跳过广告|赞助)\\s*$`),
  );

  // Theater view buttons (on sites other than YouTube, whose page says it plainly).
  // Udemy calls it "Expanded view".
  const THEATER_LABEL = either(
    /\btheat(?:er|re)\b|\bcinema mode\b|\bexpanded view\b/i,
    intl(`${words(['modo cine', 'modo teatro', 'modo cinema', 'mode cinéma', 'kinomodus', 'teatteritila(?:sta)?', 'modul (?:cinema|cinematograf|teatru)'])}|シアター ?モード|影院模式|剧场模式`),
  );
  // ...and the label that says theater view is already on ("Exit theater mode", "Default view", "Exit expanded view").
  const THEATER_ON_LABEL = either(
    /\b(exit|leave|close)\b.*\b(theat|expanded view\b)|\bdefault view\b/i,
    intl(`${words([
      'salir del modo (?:cine|teatro)', 'sair do modo (?:cinema|teatro)', 'quitter le mode cinéma', 'kinomodus (?:beenden|verlassen)',
      'poistu teatteritilasta', 'ie[șş]i(?:re)? din modul (?:cinema|cinematograf|teatru)',
      'vista predeterminada', 'visualização padrão', 'affichage par défaut', 'standardansicht', 'oletusnäkymä', 'vizualizare (?:prestabilită|implicită)',
    ])}|シアター ?モードを終了|デフォルト表示|退出(?:影院|剧场)模式|默认视图`),
  );

  // A button that hides the live chat: "Hide chat", "Close live chat", "Collapse chat".
  const HIDE_CHAT_LABEL = either(
    /^\s*(hide|close|collapse)( live)? chat\b/i,
    intl(`^\\s*(?:${words([
      '(?:ocultar|cerrar|contraer) (?:el )?chat(?: en (?:directo|vivo))?',
      '(?:ocultar|fechar|recolher) (?:o )?chat(?: ao vivo)?',
      '(?:masquer|fermer|réduire) (?:le )?chat(?: en direct)?',
      '(?:live-)?chat (?:ausblenden|schließen|einklappen)',
      '(?:piilota|sulje) (?:live)?chat',
      '(?:ascunde|închide|restrânge) chatul(?: live)?',
    ])}|(?:ライブ)?チャットを(?:非表示|閉じる|隠す)|(?:隐藏|关闭|收起)(?:聊天|聊天室|直播聊天))`),
  );

  // A site's own theme switch, by the whole of one of its labels: one that
  // gives the dark theme ("Dark", "Dark mode", "Switch to dark theme"), one
  // that gives the light one (Odysee's says "Light" while it's dark), or one
  // that just switches ("Toggle theme").
  const themeLabel = (en, other) => either(
    new RegExp(`^\\s*(?:(?:switch|change|go|turn|set)(?: on)? to |use |enable |activate |toggle )?(?:the )?(?:${en})(?: (?:mode|theme|appearance|colou?rs?|skin))?\\s*$`, 'i'),
    intl(`^\\s*(?:${other.join('|')})\\s*$`),
  );
  const THEME_DARK_LABEL = themeLabel('dark|night', [
    'oscuro', 'modo oscuro', 'tema oscuro', 'escuro', 'modo escuro', 'tema escuro', 'sombre', 'mode sombre', 'thème sombre',
    'dunkel', 'dunkler modus', 'dunkelmodus', 'dunkles design', 'tumma', 'tumma tila', 'tumma teema', 'întunecat', 'mod întunecat', 'temă întunecată',
    'ダーク', 'ダークモード', 'ダークテーマ', '深色', '深色模式', '暗色', '暗色模式', '夜间模式',
  ]);
  const THEME_LIGHT_LABEL = themeLabel('light|day', [
    'claro', 'modo claro', 'tema claro', 'clair', 'mode clair', 'thème clair',
    'hell', 'heller modus', 'hellmodus', 'helles design', 'vaalea', 'vaalea tila', 'vaalea teema', 'luminos', 'mod luminos', 'temă luminoasă',
    'ライト', 'ライトモード', 'ライトテーマ', '浅色', '浅色模式', '亮色', '亮色模式', '日间模式',
  ]);
  const THEME_TOGGLE_LABEL = either(
    /^\s*(?:(?:toggle|switch|change|cycle) (?:the )?(?:colou?r )?(?:theme|scheme|mode|appearance)|(?:colou?r )?(?:theme|appearance)(?: (?:toggle|switch|switcher))?|(?:dark\/light|light\/dark)(?: mode| theme)?|toggle (?:dark|light) mode)\s*$/i,
    intl(`^\\s*(?:cambiar tema|alternar tema|changer de thème|design wechseln|vaihda teema|schimbă tema|テーマを切り替え|切换主题)\\s*$`),
  );

  const api = { LIVE_TEXT, UNMUTE_LABEL, PLAY_LABEL, UP_NEXT_TEXT, CANCEL_NEXT, AD_TEXT, THEATER_LABEL, THEATER_ON_LABEL, HIDE_CHAT_LABEL, THEME_DARK_LABEL, THEME_LIGHT_LABEL, THEME_TOGGLE_LABEL };
  root.PlayNiceSiteText = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
