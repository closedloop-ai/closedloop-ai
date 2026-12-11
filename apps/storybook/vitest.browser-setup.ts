const style = document.createElement("style");
style.dataset.storybookBrowserTests = "no-motion";
style.textContent = `*, *::before, *::after {
  animation: none !important;
  transition: none !important;
}`;
document.head.append(style);
