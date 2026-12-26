#!/bin/bash
# Met en ligne la version commitée (HEAD) sur GitHub Pages, dans une copie à part
# (.publish/) : l'historique local et les adresses mail ne sont pas publiés.
#   https://pasrouet-code.github.io/AutoPas/
set -euo pipefail
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain)" ] || { echo "Modifications non commitées : commiter d'abord."; exit 1; }
P=.publish
if [ ! -d $P/.git ]; then
  git init -q -b main $P
  git -C $P config user.name pasrouet-code
  git -C $P config user.email pasrouet-code@users.noreply.github.com
  git -C $P config core.sshCommand "ssh -i ~/.ssh/autopas_github -o IdentitiesOnly=yes -o UserKnownHostsFile=~/.ssh/autopas_known_hosts"
  git -C $P remote add origin git@github.com:pasrouet-code/AutoPas.git
fi
git -C $P ls-files -z | (cd $P && xargs -0 rm -f)
git archive HEAD | tar -x -C $P
rm -rf $P/.claude
touch $P/.nojekyll
git -C $P add -A
git -C $P diff --cached --quiet || git -C $P commit -q -m "${1:-Mise à jour}"
git -C $P push -u origin main
