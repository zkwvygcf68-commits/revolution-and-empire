export function showCountryFlag(node, identity) {
  node.hidden = !identity;
  if (!identity) return;
  node.dataset.flag = identity.flag ?? 'monogram';
  node.style.setProperty('--country-color', identity.color);
  node.textContent = identity.flag ? '' : identity.id.toUpperCase().slice(0, 3);
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', identity.name + (identity.flag ? 'の旗' : 'の識別記号'));
  node.title = identity.name;
}
