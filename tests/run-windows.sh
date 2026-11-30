#!/usr/bin/env bash
# 在 WSL 裡測 Windows 版：造假資料 → 試跑 → 寫入 → 重跑（應無事可做）→ 還原。
# 需要：WSL、Windows 端的 powershell.exe、Node（只有測試要）。
set -euo pipefail
cd "$(dirname "$0")"
[ -d node_modules ] || npm install --no-audit --no-fund >/dev/null

WINTEMP=$(wslpath -u "$(cd /mnt/c && cmd.exe /c 'echo %TEMP%' | tr -d '\r')")
W="$WINTEMP/cdm-test-$$"               # Windows 看得到的位置
LOCAL=/tmp/cdm-fixture-$$              # 造資料用（LevelDB 在 /mnt/c 上開鎖檔不穩）
WSLDIR=/tmp/cdm-test-wsl-$$            # 假的 WSL 端對話紀錄
PS1=$(wslpath -w ../mod/tool/windows/migrate.ps1)
# 不論通過、失敗或被中斷都清掉（失敗時直接 exit，原本會留在 Windows 暫存資料夾）
trap 'rm -rf "$W" "$W.before" "$W.mismatch-before" "$LOCAL" "$WSLDIR"' EXIT

run_ps() {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PS1" \
    -AppDataRoot "$(wslpath -w "$W/app")" -ClaudeHome "$(wslpath -w "$W/claude-home")" \
    -BackupRoot "$(wslpath -w "${BK:-$W/backups}")" -SkipAppCheck -NoRelaunch -Yes -From 11111111 "$@" | tr -d '\r'
}
restore_ps() {
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PS1" -AppDataRoot "$(wslpath -w "$W/app")" \
    -SkipAppCheck -Yes -Restore "$(wslpath -w "$(ls -d "$1"/*/ | head -1)")" | tr -d '\r' >/dev/null
  node verify.mjs restored "$W" "$W.before"
}

# 守門：Windows PowerShell 5.1 把沒有 BOM 的 UTF-8 當 Big5 讀，中文註解會吞掉下一行程式碼
for f in ../mod/tool/windows/*.ps1 ../mod/tool/windows/*.cs ./*.ps1; do
  [ "$(head -c3 "$f" | od -An -tx1 | tr -d ' ')" = "efbbbf" ] || { echo "  NG  $f 缺 UTF-8 BOM"; exit 1; }
done
echo "  ok  所有 .ps1／.cs 都有 BOM"

node fixture.mjs "$LOCAL" "$WSLDIR" >/dev/null
rm -rf "$W" && mkdir -p "$W" && cp -r "$LOCAL/." "$W/"
rm -rf "$W.before" && cp -r "$W" "$W.before"

echo "######## 試跑"
run_ps -DryRun -PlanJson "$(wslpath -w "$W/plan.json")"
node verify.mjs dryrun "$W" "$W.before"

echo; echo "######## 寫入"
run_ps -PlanJson "$(wslpath -w "$W/plan.json")"
node verify.mjs apply "$W" "$W.before"

echo; echo "######## 重跑（已搬過，應該什麼都不做）"
out=$(run_ps)
echo "$out" | tail -3
echo "$out" | grep -q '沒有需要搬的東西' && echo "  ok  重跑無事可做" || { echo "  NG  重跑還想寫東西"; exit 1; }

echo; echo "######## 還原"
restore_ps "$W/backups"

echo; echo "######## 舊版備份（沒記下搬了哪些）：照舊整個換回備份時的樣子"
BK="$W/backups-old" run_ps -Projects "/p/a,/p/c" -Presets none >/dev/null
node -e 'const fs=require("fs"),f=process.argv[1],m=JSON.parse(fs.readFileSync(f,"utf8").replace(/^\uFEFF/,""));delete m.addedSessions;delete m.addedArchived;fs.writeFileSync(f,JSON.stringify(m))' "$(ls -d "$W/backups-old"/*/)manifest.json"
restore_ps "$W/backups-old"

echo; echo "######## 還原只拿掉那次搬進來的：遷移後用過的、之後新開的留著"
BK="$W/backups-undo" run_ps -Projects "/p/a,/p/c" -Presets none >/dev/null
node verify.mjs touch "$W" "$W.before"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PS1" -AppDataRoot "$(wslpath -w "$W/app")" -SkipAppCheck -Yes -Restore "$(wslpath -w "$(ls -d "$W/backups-undo"/*/ | head -1)")" | tr -d '\r' >/dev/null
node verify.mjs undone "$W" "$W.before"
T_DIR="$W/app/claude-code-sessions/22222222-2222-4222-8222-222222222222/22222222-2222-4222-8222-2222222222aa"
rm -f "$T_DIR"/local_aaaaaaaa-0000-4000-8000-00000000000[an].json; node verify.mjs restored "$W" "$W.before"   # 其餘都和遷移前一樣

echo; echo "######## 依參數選擇（專案 /p/a、/p/c＋環境 garden）"
BK="$W/backups-sel" run_ps -Projects "/p/a,/p/c" -Presets garden -PlanJson "$(wslpath -w "$W/plan.json")" >/dev/null
node verify.mjs selected "$W" "$W.before"
restore_ps "$W/backups-sel"

echo; echo "######## 全部資料夾（同步選「全部」：專案 all＋環境 all，結果要和不指定一樣）"
BK="$W/backups-all" run_ps -Projects all -Presets all -PlanJson "$(wslpath -w "$W/plan.json")" >/dev/null
node verify.mjs apply "$W" "$W.before"
restore_ps "$W/backups-all"

echo; echo "######## 環境跟著資料夾走（專案 /p/a、/p/garden＋環境 folders）"
BK="$W/backups-fold" run_ps -Projects "/p/a,/p/garden" -Presets folders -PlanJson "$(wslpath -w "$W/plan.json")" >/dev/null
node verify.mjs folders "$W" "$W.before"
restore_ps "$W/backups-fold"

echo; echo "######## 上層資料夾含子資料夾（專案 /p＋環境 folders：底下的專案、環境、資料夾設定都算）"
BK="$W/backups-under" run_ps -Projects "/p" -Presets folders -PlanJson "$(wslpath -w "$W/plan.json")" >/dev/null
node verify.mjs under "$W" "$W.before"
restore_ps "$W/backups-under"

echo; echo "######## 勾選視窗（測試替身：專案 f、a＋環境 notebook，展開只留 f）"
# 環境變數要傳進 Windows 的 powershell.exe：WSLENV 列出要帶過去的變數
BRAID_TEST_PICKS='2,4,6;1' WSLENV="BRAID_TEST_PICKS${WSLENV:+:$WSLENV}" BK="$W/backups-pick" run_ps -PlanJson "$(wslpath -w "$W/plan.json")" >/dev/null
node verify.mjs picked "$W" "$W.before"
restore_ps "$W/backups-pick"

echo; echo "######## 備份資料夾同一秒不撞名"
# 先把接下來 30 秒會用到的時間名稱（本地時間與 UTC 都建）佔掉：工具要改用 -2，不能寫進已存在的資料夾。
# 時間只讀一次、以它為基準連續建：每圈重讀現在時間的話，/mnt/c 上建資料夾慢，跨秒就會空出一格（2026-10-19 假紅過）
mkdir -p "$W/backups-col"; base=$(date +%s)
for i in $(seq 0 30); do mkdir -p "$W/backups-col/$(date -d "@$((base + i))" +%Y%m%d-%H%M%S)" "$W/backups-col/$(date -u -d "@$((base + i))" +%Y%m%d-%H%M%S)"; done
BK="$W/backups-col" run_ps -Projects "/p/a" -Presets none >/dev/null
made=$(find "$W/backups-col" -name manifest.json | xargs -r dirname)
[ "$(echo "$made" | grep -c -- '-2$')" = 1 ] && [ "$(find "$W/backups-col" -mindepth 2 | grep -vc "^$made")" = 0 ] \
  && echo "  ok  改用 -2，佔住的資料夾都沒被寫入" || { echo "  NG  備份資料夾撞名處理不對"; find "$W/backups-col" -maxdepth 2; exit 1; }
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PS1" -AppDataRoot "$(wslpath -w "$W/app")" -SkipAppCheck -Yes -Restore "$(wslpath -w "$made")" | tr -d '\r' >/dev/null
node verify.mjs restored "$W" "$W.before"

echo; echo "######## 目前帳號說法不一致"
# 兩處紀錄對目前帳號說法不一致（config.json 指向舊帳號、Local Storage 確認的是新帳號）：要停下來、不寫任何東西
node -e 'const fs=require("fs"),f=process.argv[1],c=JSON.parse(fs.readFileSync(f));c.lastKnownAccountUuid="11111111-1111-4111-8111-111111111111";fs.writeFileSync(f,JSON.stringify(c))' "$W/app/config.json"
cp -r "$W" "$W.mismatch-before"
set +e
out=$(powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PS1" -AppDataRoot "$(wslpath -w "$W/app")" -ClaudeHome "$(wslpath -w "$W/claude-home")" \
  -BackupRoot "$(wslpath -w "$W/backups2")" -SkipAppCheck -NoRelaunch -Yes 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}")
rc=$?
set -e
[ "$rc" = 2 ] && echo "  ok  結束碼 2" || { echo "  NG  結束碼 $rc（預期 2）"; echo "$out"; exit 1; }
echo "$out" | grep -q '說法不一致' && echo "  ok  說明為什麼停" || { echo "  NG  沒有說明"; echo "$out"; exit 1; }
[ ! -e "$W/backups2" ] && diff -rq "$W/app" "$W.mismatch-before/app" >/dev/null && echo "  ok  什麼都沒寫" || { echo "  NG  有東西被改了"; exit 1; }
rm -rf "$W.mismatch-before"

rm -rf "$W" "$W.before" "$LOCAL" "$WSLDIR"
echo; echo "######## LevelDB 邊界"
node leveldb-edge.mjs ps
echo; echo "Windows 版測試全部通過"
