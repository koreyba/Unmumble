// The labels keep their intrinsic widths (including gutters) in both layouts.
// Observe them as well as the bar so translations and font scaling can restore text.
export function observeNavigationLabels(nav: HTMLElement | null) {
  if (!nav || typeof ResizeObserver === "undefined") return;
  const labels = Array.from(nav.querySelectorAll(".site-primary-link-label"));
  let availableWidth = 0;
  const observer = new ResizeObserver(entries => {
    for (const entry of entries) {
      if (entry.target === nav) availableWidth = entry.contentRect.width;
    }
    // The 50px tab has 22px left below the 26px icon and its 2px gap.
    const sizes = labels.map(label => label.getBoundingClientRect());
    const width = sizes.reduce((sum, size) => sum + size.width, 0);
    nav.toggleAttribute("data-labels-fit", width <= availableWidth && sizes.every(size => size.height <= 22));
  });
  observer.observe(nav);
  for (const label of labels) observer.observe(label);
  return () => observer.disconnect();
}
