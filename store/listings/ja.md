# Play Nice store listing: Japanese (日本語)

In the Developer Dashboard, open **Store listing**, pick **Japanese** from the language menu at the top, and paste the description below. The name and summary come from the package (`extension/_locales/ja/messages.json`), so there's nothing to type for those. Upload this language's screenshots too (below). Everything else (category, promo tiles, privacy) is shared with the English listing in `../LISTING.md`.

### Name (from the package)

```
Play Nice
```

### Summary (from the package, 67 of 132 characters)

```
Web の動画プレーヤーを思いどおりに。サイト別の再生速度、スキップ、自動再生と音声の制御、ループや次の動画の停止、シアター表示など。
```

### Description (1445 characters)

```
Play Nice は、Web サイトの動画プレーヤーを思いどおりに動かします。

動画はサイトごとに選んだ速度で始まり、困った動きはなくなります。勝手な自動再生、突然の音声、終わらないループ、勝手に始まる次の動画、止まってばかりのライブ配信とはお別れです。

どこでも、あなたの速度で
• サイトごとに速度を設定: 動画サイトは 2x、ニュースサイトは 1.5x、それ以外は既定の速度。
• 動画上の小さな操作パネルで、速度の変更と前後へのスキップ。
• サイトが速度を元に戻そうとしても、あなたの速度を保ちます。

じゃまにならない操作パネル
• サイトごとに、マウスを乗せたとき・ポインターの近く・常に・表示しない、から選べます。
• 好きな隅に置くことも、多くの人気プレーヤーではプレーヤー自身の操作バーに組み込むこともできます。
• 速度にポインターを乗せたままにすると、選んだ最大 5 つのクイック操作（ポップアウト プレーヤー、1x、ミュート、最初から、シアター表示、ダークテーマなど）のメニューが開きます。それぞれにキーボード ショートカットも設定できます。
• 上でスクロールすると、速度を変えたり動画内を移動したりできます。
• パネルの中央には速度か、代わりに再生／一時停止ボタンを表示できます。すべてのサイトでも、一部のサイトだけでも。

サイトごとにプレーヤーをしつける
• 自動再生: 常に自動再生、またはブロック。
• 音声: 常に音を出す、または常にミュート。
• ループと次の動画の自動再生をブロック。
• オプション: バックグラウンドのタブの再生を一時停止し、戻ると再開。
• 動画をシアター表示または標準表示で開く。
• 配信の横のライブチャットを隠す。
• ダークテーマ: サイトにダークテーマがあればそれをオンにし、なければページをグレーまたは黒に暗くします。
• ポップアウト プレーヤー: 動画を常に手前に表示される専用ウィンドウで再生。
• オプション: 再開時に少し戻す。長く一時停止したあとは数秒前から再生します（設定で調整可能）。
• オプション: 長めの動画は前回の位置を 24 時間記憶。

ライブ配信とバッファリングにも賢く対応
• ライブ配信は自動で 1x で再生。
• オプション: バッファリングが続くと速度を落とし、安定したら元に戻します。

すべてあなたが決められます
• タブ付きのツールバー ポップアップ（再生、オーバーレイ、表示）で、今いるサイトのすべてを設定できます。タブはポインターを乗せるか、クリックで開きます。設定ページはすべてのサイトにまとめて適用されます。
• ポップアップと設定ページのアクセントカラーと、ロゴの色を選べます。
• Play Nice はすべてのサイトで、またはサイトごとに無効にできます。
• 速度、スキップ、ミュート、ポップアウト、サイトごとの各スイッチにキーボード ショートカット。
• 音楽、ポッドキャスト、ラジオ、オーディオブックのサイトには何もしません。リストはいつでも編集できます。
• 設定は Chrome で同期され、いつでもバックアップと復元ができます。

プライバシーを最優先
Play Nice はすべてブラウザの中で動きます。データの収集なし、送信なし、アカウント不要、広告も一切ありません。

標準的な HTML5 動画があるサイトならどこでも使えます。
```

### Screenshots (1280 × 800)

With this language picked, replace the English screenshots with these, in this order:

| Field | File |
|---|---|
| Screenshot 1 | `store/images/ja/screenshot-1-speed.png` |
| Screenshot 2 | `store/images/ja/screenshot-2-popup.png` |
| Screenshot 3 | `store/images/ja/screenshot-3-docked.png` |
| Screenshot 4 | `store/images/ja/screenshot-4-skip.png` |
| Screenshot 5 | `store/images/ja/screenshot-5-settings.png` |

To remake them after the extension changes: `node tools/store_images.js ja`.
