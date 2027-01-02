#!/usr/bin/env bash
# Deploy the committed site to https://lisitsyn.me.
#
# Builds the committed site into build/ (make build: the styles inlined and
# the scripts bundled by tools/build_site.py) and uploads it through
# Terraform (aws_s3_object.website_files), so new files are created, changed
# ones replaced and removed ones deleted, and the state matches what is live.
# Then clears the CloudFront cache and checks every file served live is the
# built one (tools/check_live.sh). Stops if Terraform fails.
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
plan_file="$PWD/deploy.tfplan"
trap 'rm -f "$plan_file"' EXIT
# Runs "$@", showing only its lines that match $1; all of them if it fails, and then stops.
show_only() {
  local lines="$1" output
  shift
  if ! output=$("$@" 2>&1); then
    echo "$output" >&2
    echo "$1 $2 failed; stopping here." >&2
    exit 1
  fi
  grep -E "$lines" <<< "$output" || true
}
show_only '^  # |^Plan:|^No changes' \
  terraform plan -input=false -no-color -target=aws_s3_object.website_files -out=deploy.tfplan
show_only '^Apply complete' terraform apply -input=false -no-color deploy.tfplan
distribution=$(terraform output -raw cloudfront_distribution_id)
url=$(terraform output -raw website_url)
cd ..

echo "Clearing the CloudFront cache..."
invalidation=$(aws cloudfront create-invalidation --distribution-id "$distribution" \
  --paths '/*' --query Invalidation.Id --output text)
aws cloudfront wait invalidation-completed --distribution-id "$distribution" --id "$invalidation"

echo "Checking $url..."
if ! tools/check_live.sh "$url"; then
  echo "What is live is not all $(git rev-parse --short HEAD)" >&2
  exit 1
fi
echo "$(git rev-parse --short HEAD) is live"
