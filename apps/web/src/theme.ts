// Light-only workspace. Discard the retired preference from older installations.
export function initializeWorkspaceAppearance() {
  localStorage.removeItem("verakis.theme");
  document.documentElement.style.colorScheme = "light";
}
