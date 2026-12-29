// Apply the saved theme before first paint so the page doesn't flash
// the wrong colors. The main script keeps this in sync afterwards.
// The default is "light": no saved theme, or the old "auto" default
// (saved before lightThemeDefaultApplied existed), starts light even
// on a dark-mode device. An explicit "dark", and an "auto" chosen
// after that migration, are respected.
(function(){
  try{
    var saved = JSON.parse(localStorage.getItem("zenbu-sorotta-okaimono-v1") || "null");
    var theme = saved && saved.theme;
    document.documentElement.dataset.theme =
      (theme === "dark" ||
       (theme === "auto" && saved.lightThemeDefaultApplied === true))
        ? theme : "light";
    // Also apply the current store's color before first paint.
    var colors = ["yamabuki","pink","mint","sky","lavender"];
    var stores = (saved && Array.isArray(saved.stores)) ? saved.stores : [];
    var current = null;
    for(var i = 0; i < stores.length; i++){
      if(stores[i] && stores[i].id === saved.currentStoreId) current = stores[i];
    }
    if(!current && stores.length) current = stores[0];
    document.documentElement.dataset.storeColor =
      (current && colors.indexOf(current.color) >= 0) ? current.color : "yamabuki";
  }catch(e){
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.storeColor = "yamabuki";
  }
})();
