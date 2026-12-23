// Shows this site's own address in the setup steps.
for (const node of document.querySelectorAll('[data-origin]')) node.textContent = location.origin;
