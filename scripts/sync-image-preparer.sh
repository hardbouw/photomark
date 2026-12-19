#!/bin/sh
# Copies the Image Preparer's source from its own repo into src/image-preparer/ (PhotoMark's second window).
#   npm run sync:image-preparer            from ../../Image-Preparer, or pass another path
# Never edit src/image-preparer/ here: change it in the Image-Preparer repo, then sync.
set -e
cd "$(dirname "$0")/.."
FROM=${1:-../../Image-Preparer}
[ -f "$FROM/src/components/ImagePreparerClient.tsx" ] || { echo "Image Preparer not found at $FROM" >&2; exit 1; }
rsync -a --delete --exclude vite-env.d.ts --exclude .DS_Store "$FROM/src/" src/image-preparer/
DIRTY=$(git -C "$FROM" status --porcelain -- src)
echo "$(git -C "$FROM" log -1 --format='%h %cs %s')${DIRTY:+ (plus uncommitted changes)}" > src/image-preparer/SYNCED_FROM_IMAGE_PREPARER
cat src/image-preparer/SYNCED_FROM_IMAGE_PREPARER
