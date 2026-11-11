#!/usr/bin/env bash
# Provisioning Seleksiin di VPS Ubuntu/Debian.
#
#   sudo bash deploy/provision.sh
#
# Yang dipasang: Node 22, pnpm, PostgreSQL, PM2, dan salah satu web server:
#   * nginx  — bila server masih bersih (deploy/nginx.conf)
#   * Apache — bila Apache sudah memegang port 80/443, mis. server yang juga
#              melayani domain lain (deploy/apache.conf)
#
# Skrip ini idempoten: aman dijalankan ulang.

set -Eeuo pipefail

APP_DIR="/var/www/seleksiin"
APP_USER="seleksiin"
DB_NAME="seleksiin"
# Pemilik tabel. Dipakai migrasi + kerja sistem (pg-boss, retensi, audit login).
DB_OWNER="seleksiin"
# Role RUNTIME untuk API/worker. Sengaja BUKAN pemilik tabel: RLS dilewati oleh
# pemilik, jadi kalau API connect sebagai owner, jaminan "kandidat hanya terlihat
# pemilik lowongan" menjadi bohong tanpa satu pun pesan galat.
DB_USER="seleksiin_app"
DB_PASS_FILE="/etc/seleksiin/db_pass"
APP_DB_PASS_FILE="/etc/seleksiin/app_db_pass"
NODE_MAJOR=22
# Domain produksi. Bisa ditimpa: SELEKSIIN_DOMAIN=domain.lain sudo -E bash ...
SELEKSIIN_DOMAIN="${SELEKSIIN_DOMAIN:-seleksi.buatincv.ai.id}"

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[!] %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m[x] %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "jalankan dengan sudo"

# ------------------------------------------------------------ web server mana?
if systemctl is-active --quiet apache2 2>/dev/null; then
  WEB_SERVER="apache"
elif systemctl is-active --quiet nginx 2>/dev/null; then
  WEB_SERVER="nginx"
else
  WEB_SERVER="nginx"
fi

# ---------------------------------------------------------------- sistem dasar
log "Paket dasar"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg git poppler-utils \
  postgresql postgresql-contrib python3 python3-pip python3-pil \
  build-essential ufw certbot

# PyMuPDF tidak punya paket apt di Ubuntu 24.04, jadi dipasang lewat pip.
# Tanpa ini `apps/api/src/render_pages.py` gagal dan setiap CV desain berakhir
# "Gagal Baca" walau berkasnya sehat.
log "PyMuPDF (render halaman PDF)"
python3 -m pip install --break-system-packages -q --disable-pip-version-check pymupdf || warn "PyMuPDF gagal dipasang — CV pindaian/desain akan Gagal Baca"
python3 - <<'PY' || warn "Pemeriksaan PyMuPDF/Pillow tidak lulus"
import fitz, PIL
print(f"    PyMuPDF {fitz.version[1]}, Pillow {PIL.__version__}")
PY

log "Web server: ${WEB_SERVER}"
if [[ "$WEB_SERVER" == "apache" ]]; then
  apt-get install -y -qq apache2 python3-certbot-apache
  a2enmod proxy proxy_http headers rewrite ssl >/dev/null
  # mod_remoteip menyusun IP asli di balik Cloudflare/CDN. Bukan syarat mutlak:
  # tanpa modul ini Apache tetap meneruskan X-Forwarded-For seperti biasa.
  a2enmod remoteip >/dev/null 2>&1 || warn "mod_remoteip tidak tersedia — X-Forwarded-For dipakai apa adanya"
else
  apt-get install -y -qq nginx python3-certbot-nginx
fi

# ---------------------------------------------------------------------- Node
if ! command -v node >/dev/null || [[ "$(node -v | cut -c2- | cut -d. -f1)" -lt $NODE_MAJOR ]]; then
  log "Node.js ${NODE_MAJOR}"
  install -d /usr/share/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor -o /usr/share/keyrings/nodesource.gpg
  echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs
else
  warn "Node $(node -v) sudah ada"
fi

log "pnpm & pm2"
corepack enable
# Versi dikunci: pnpm 12+ memindahkan `onlyBuiltDependencies` keluar dari
# package.json, sehingga postinstall esbuild diblokir dan build gagal.
corepack prepare pnpm@10.18.3 --activate
npm install -g pm2 --silent

# ----------------------------------------------------------------- pemakai app
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  log "User sistem $APP_USER"
  useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"
fi

# -------------------------------------------------------------------- database
log "PostgreSQL"
systemctl enable --now postgresql

install -d -m 0750 /etc/seleksiin

# Sandi pemilik tabel (migrasi + kerja sistem).
if [[ -f "$DB_PASS_FILE" ]]; then
  warn "sandi pemilik database sudah ada, dipakai ulang"
else
  openssl rand -base64 24 | tr -d '/+=' | cut -c1-32 > "$DB_PASS_FILE"
  chmod 0600 "$DB_PASS_FILE"
fi
DB_PASS="$(cat "$DB_PASS_FILE")"

# Sandi role runtime. Sengaja BEDA dari pemilik: kalau kredensial aplikasi
# bocor, penyerang tidak otomatis memegang akun yang melewati RLS.
if [[ -f "$APP_DB_PASS_FILE" ]]; then
  warn "sandi role runtime sudah ada, dipakai ulang"
else
  openssl rand -base64 24 | tr -d '/+=' | cut -c1-32 > "$APP_DB_PASS_FILE"
  chmod 0600 "$APP_DB_PASS_FILE"
fi
APP_DB_PASS="$(cat "$APP_DB_PASS_FILE")"

pg_exists() { sudo -u postgres psql -tAc "$1" | grep -q 1; }

pg_exists "SELECT 1 FROM pg_roles WHERE rolname='${DB_OWNER}'" \
  || sudo -u postgres psql -c "CREATE ROLE ${DB_OWNER} LOGIN CREATEDB PASSWORD '${DB_PASS}'"
pg_exists "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" \
  || sudo -u postgres psql -c "CREATE ROLE ${DB_USER} LOGIN PASSWORD '${APP_DB_PASS}'"
sudo -u postgres psql -c "ALTER ROLE ${DB_OWNER} PASSWORD '${DB_PASS}'" >/dev/null
sudo -u postgres psql -c "ALTER ROLE ${DB_USER} PASSWORD '${APP_DB_PASS}'" >/dev/null

pg_exists "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" \
  || sudo -u postgres createdb -O "${DB_OWNER}" "${DB_NAME}"

# pg-boss (lewat koneksi owner) butuh membuat schema; role runtime hanya
# memerlukan akses tabel lewat RLS.
sudo -u postgres psql -d "${DB_NAME}" -c "GRANT CONNECT ON DATABASE ${DB_NAME} TO ${DB_USER}" >/dev/null
sudo -u postgres psql -d "${DB_NAME}" -c "GRANT USAGE, CREATE ON SCHEMA public TO ${DB_USER}" >/dev/null

# ----------------------------------------------------------------- kode aplikasi
install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"

if [[ -d "$APP_DIR/.git" ]]; then
  if sudo -u "$APP_USER" git -C "$APP_DIR" remote get-url origin >/dev/null 2>&1; then
    log "Kode sudah ada — tarik pembaruan"
    sudo -u "$APP_USER" git -C "$APP_DIR" pull --ff-only
  else
    warn "Repo di $APP_DIR tidak punya remote — pembaruan dilewati"
  fi
else
  warn "Letakkan kode di $APP_DIR (git clone ...), lalu jalankan ulang skrip ini."
  warn "Kalau kode sudah ada dan bukan repo git, skrip tetap lanjut."
fi

[[ -f "$APP_DIR/package.json" ]] || die "package.json tidak ditemukan di $APP_DIR"

# ------------------------------------------------------------------------ env
# Berkas rahasia produksi: .env.production (dibaca ecosystem.config.cjs dan
# scripts/env.ts). .env tetap dipakai untuk pengembangan lokal.
ENV_FILE="$APP_DIR/.env.production"
if [[ ! -f "$ENV_FILE" ]]; then
  log "Membuat .env.production dari .env.production.example"
  cp "$APP_DIR/.env.production.example" "$ENV_FILE"
  sed -i "s|^DATABASE_URL=.*|DATABASE_URL=postgres://${DB_OWNER}:${DB_PASS}@127.0.0.1:5432/${DB_NAME}|" "$ENV_FILE"
  grep -q '^APP_DATABASE_URL=' "$ENV_FILE" || printf 'APP_DATABASE_URL=\n' >> "$ENV_FILE"
  sed -i "s|^APP_DATABASE_URL=.*|APP_DATABASE_URL=postgres://${DB_USER}:${APP_DB_PASS}@127.0.0.1:5432/${DB_NAME}|" "$ENV_FILE"
  sed -i "s|^CONTACT_KEY=.*|CONTACT_KEY=$(openssl rand -hex 32)|" "$ENV_FILE"
  sed -i "s|^NODE_ENV=.*|NODE_ENV=production|" "$ENV_FILE"
  # Semua origin ini wajib terdaftar sebagai Authorized redirect URI
  # (dan Authorized JavaScript origin) di Google Console.
  sed -i "s|^APP_URL=.*|APP_URL=https://${SELEKSIIN_DOMAIN}|" "$ENV_FILE"
  sed -i "s|^OAUTH_ORIGINS=.*|OAUTH_ORIGINS=https://${SELEKSIIN_DOMAIN},http://localhost:3000,http://127.0.0.1:3000|" "$ENV_FILE"
  sed -i "s|^WEB_ORIGIN=.*|WEB_ORIGIN=https://${SELEKSIIN_DOMAIN}|" "$ENV_FILE"
  # Di server, login Google WAJIB aktif walau DEV_MODE di contoh masih true.
  sed -i "s|^DEV_MODE=.*|DEV_MODE=false|" "$ENV_FILE"
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
  chmod 0600 "$ENV_FILE"
  warn "Isi dulu AI_API_KEY, GOOGLE_*, ADMIN_EMAILS di $ENV_FILE sebelum dipakai."
  warn "CONTACT_KEY sudah dibuat acak di sana — jangan diubah setelah ada data."
else
  warn ".env.production sudah ada, tidak disentuh"
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
fi

# ---------------------------------------------------------------------- build
log "Pasang dependensi & build"
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && CI=true pnpm install --frozen-lockfile || CI=true pnpm install"
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && pnpm db:migrate"
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && pnpm build:web"

mkdir -p "$APP_DIR/logs" && chown -R "$APP_USER:$APP_USER" "$APP_DIR/logs"

# Server standalone Next butuh aset statis disalin ke sebelah server.js.
STANDALONE="$APP_DIR/apps/web/.next/standalone/apps/web"
if [[ -d "$STANDALONE" ]]; then
  log "Menyalin aset statis ke keluaran standalone"
  cp -r "$APP_DIR/apps/web/.next/static" "$STANDALONE/.next/static" 2>/dev/null || true
  cp -r "$APP_DIR/apps/web/public" "$STANDALONE/public" 2>/dev/null || true
  chown -R "$APP_USER:$APP_USER" "$APP_DIR/apps/web/.next/standalone"
  # Salinan env di keluaran build berisi rahasia; jangan biarkan terbaca umum.
  chmod 0600 "$APP_DIR/apps/web/.next/standalone/.env" 2>/dev/null || true
fi

# ------------------------------------------------------------------------ PM2
log "Menyalakan proses lewat PM2"
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && pm2 delete all >/dev/null 2>&1 || true"
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && pm2 start ecosystem.config.cjs"
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && pm2 save"
env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$APP_USER" --hp "/home/$APP_USER" | tail -1 | bash || true

# ---------------------------------------------------------------- web server
log "Konfigurasi ${WEB_SERVER}"
if [[ "$WEB_SERVER" == "apache" ]]; then
  sed "s/seleksiin.example.id/${SELEKSIIN_DOMAIN}/g" \
    "$APP_DIR/deploy/apache.conf" > /etc/apache2/sites-available/seleksiin.conf
  a2ensite seleksiin >/dev/null
  apache2ctl configtest
  systemctl reload apache2
else
  sed "s/seleksiin.example.id/${SELEKSIIN_DOMAIN}/g" \
    "$APP_DIR/deploy/nginx.conf" > /etc/nginx/sites-available/seleksiin
  ln -sf /etc/nginx/sites-available/seleksiin /etc/nginx/sites-enabled/seleksiin
  rm -f /etc/nginx/sites-enabled/default
  nginx -t
  systemctl reload nginx
fi

log "Firewall"
ufw allow OpenSSH >/dev/null 2>&1 || true
if [[ "$WEB_SERVER" == "apache" ]]; then
  ufw allow 'Apache Full' >/dev/null 2>&1 || { ufw allow 80/tcp >/dev/null 2>&1 || true; ufw allow 443/tcp >/dev/null 2>&1 || true; }
else
  ufw allow 'Nginx Full' >/dev/null 2>&1 || true
fi
yes | ufw enable >/dev/null 2>&1 || true

if [[ "$WEB_SERVER" == "apache" ]]; then
  CERTBOT_ARGS="--apache"
else
  CERTBOT_ARGS="--nginx"
fi

cat <<EOF

  Selesai.

  Aplikasi   : $APP_DIR  (user $APP_USER)
  Database   : $DB_NAME / runtime $DB_USER / pemilik $DB_OWNER
               sandi owner : $DB_PASS_FILE
               sandi runtime: $APP_DB_PASS_FILE
  Proses     : pm2 status   ·   log: $APP_DIR/logs/
  Domain     : https://${SELEKSIIN_DOMAIN}
  API        : http://127.0.0.1:3001/api/v1/health
  Web        : http://127.0.0.1:3000/

  Langkah manual berikutnya:
    1. Isi AI_API_KEY, GOOGLE_CLIENT_ID/SECRET, ADMIN_EMAILS di $APP_DIR/.env.production,
       lalu: sudo -u $APP_USER pm2 restart all
       (NODE_ENV=production, DEV_MODE=false, DATABASE_URL, APP_DATABASE_URL,
        CONTACT_KEY acak sudah disetel skrip ini.)
       LOGIN GOOGLE TERBUKA: akun Google siapa pun yang masuk otomatis dibuat
       sebagai HRD. ADMIN_EMAILS hanya memaksa peran admin saat login pertama;
       setelah itu promosi hrd -> admin dilakukan dari panel User di aplikasi.
    2. Pasang sertifikat (DNS harus sudah menunjuk ke server ini):
       certbot ${CERTBOT_ARGS} -d ${SELEKSIIN_DOMAIN} -m <email> --agree-tos --redirect
    3. Pastikan Google Console punya Authorized redirect URI:
       https://${SELEKSIIN_DOMAIN}/api/v1/auth/google/callback
    4. Uji dari luar: curl -s https://${SELEKSIIN_DOMAIN}/api/v1/health

EOF