set -eu
cd "$(dirname "$0")/.."

redis-cli ping
pg_isready -h localhost

bun install
bun install --cwd api

cp -n api/.env.example api/.env || true
cp -n apps/web/.env.example apps/web/.env.local || true
cp -n apps/admin/.env.example apps/admin/.env.local || true

cd api
bunx --bun prisma generate
bunx --bun prisma migrate deploy
bun run db:migrate:e2e

cd ../apps/web
bunx playwright install chromium
