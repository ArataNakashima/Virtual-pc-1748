# ゲストイメージ置き場

このフォルダのファイルは `<base>/images/...` で配信されます（開発時は `/images/...`、GitHub Pages では `/<repo>/images/...`）。BIOS 画面の Storage タブで URL として指定できます
（IndexedDB / OPFS の仮想ストレージへ「インポート」して使うこともできます）。

既定の起動ディスクは `linux-python.img`（hda）です。必要なら次のどれかを置いてください。

| 用途 | ファイル名の例 | BIOS のスロット |
| --- | --- | --- |
| Python 入り Linux の HDD イメージ | `linux-python.img` | Primary disk (hda) |
| ISO（ライブ CD など） | `linux.iso` | CD-ROM |
| カーネル直接起動 | `bzImage` + `initrd.img` | Kernel / Initrd |

ゲストの要件（ターミナル連携と「VM で実行」に必要）:

- 32bit x86 の Linux（64bit カーネルは v86 非対応）
- `python3` が入っていること
- シリアルコンソール: カーネル引数に `console=ttyS0`、`ttyS0` で getty / シェルが動くこと
- 共有フォルダ（任意）: カーネルが 9p / virtio に対応していること
