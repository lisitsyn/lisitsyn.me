#!/usr/bin/env bash
# Deploy the committed site to https://lisitsyn.me.
#
# Builds the committed site into build/ (make build: the styles inlined and
# the scripts bundled by tools/build_site.py) and uploads it through
# Terraform (aws_s3_object.website_files), so new files are created, changed
# ones replaced and removed ones deleted, and the state matches what is live.
# Then clears the CloudFront cache and checks every file served live is
# byte-for-byte the built one, or the compressed one beside it (*.br, see
# tools/build_site.py), which is served in its place.
#
# Refuses to run with uncommitted changes to the site, so what is live is
# always a commit, or when the tests (make test) fail.
#
# Usage: tools/deploy.sh   (or: make update)
set -euo pipefail

cd "$(dirname "$0")/.."
SITE_PATHS=('*.html' favicon.ico apple-touch-icon.png robots.txt sitemap.xml assets css)

# The build scripts shape what goes live, so they must be committed too.
CHECKED_PATHS=("${SITE_PATHS[@]}" tools/build_site.py tools/pack_models.mjs)

if [ -n "$(git status --porcelain -- "${CHECKED_PATHS[@]}")" ]; then
  echo "Uncommitted site changes; commit them first:" >&2
  git status --short -- "${CHECKED_PATHS[@]}" >&2
  exit 1
fi

if ! test_output=$(make -s test 2>&1); then
  echo "$test_output" >&2
  echo "Tests failed; not deploying." >&2
  exit 1
fi

make -s build

cd terraform
terraform init -input=false >/dev/null
terraform plan -input=false -no-color -target=aws_s3_object.website_files -out=deploy.tfplan |
  grep -E '^  # |^Plan:|^No changes' || true
terraform apply -input=false -no-color deploy.tfplan | grep -E '^Apply complete' || true
rm -f deploy.tfplan
distribution=$(terraform output -raw cloudfront_distribution_id)
url=$(terraform output -raw website_url)
cd ..

echo "Clearing the CloudFront cache..."
invalidation=$(aws cloudfront create-invalidation --distribution-id "$distribution" \
  --paths '/*' --query Invalidation.Id --output text)
aws cloudfront wait invalidation-completed --distribution-id "$distribution" --id "$invalidation"

echo "Checking $url..."
checked=0 different=0
while IFS= read -r file; do
  checked=$((checked + 1))
  built="build/$file"
  if [ -f "$built.br" ]; then
    built="$built.br"
    if ! curl -sfI "$url/$file" | grep -qi '^content-encoding: br'; then
      echo "NOT MARKED AS COMPRESSED: $url/$file" >&2
      different=$((different + 1))
      continue
    fi
  fi
  if [ "$(curl -sf "$url/$file" | shasum)" != "$(shasum < "$built")" ]; then
    echo "DIFFERENT: $url/$file" >&2
    different=$((different + 1))
  fi
done < <(cd build && find . -type f ! -name '*.br' | sed 's|^\./||' | sort)

if [ "$different" -gt 0 ]; then
  echo "$different of $checked files served live differ from $(git rev-parse --short HEAD)" >&2
  exit 1
fi
echo "Live: all $checked files match $(git rev-parse --short HEAD)"
