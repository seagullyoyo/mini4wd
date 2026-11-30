(() => {
  "use strict";

  const users = window.Mini4wdKit.users;
  const dialog = document.getElementById("userDialog");
  const select = document.getElementById("userSelect");
  const currentName = document.getElementById("currentUserName");
  const newName = document.getElementById("newUserName");
  const error = document.getElementById("userError");

  function render() {
    const current = users.current();
    document.getElementById("userButtonName").textContent = current.name;
    select.replaceChildren(...users.list().map((user) => {
      const option = document.createElement("option");
      option.value = user.id;
      option.textContent = user.name;
      return option;
    }));
    select.value = current.id;
    currentName.value = current.name;
  }

  function run(action) {
    try {
      action();
      error.textContent = "";
    } catch (failure) {
      error.textContent = failure.message;
      render();
    }
  }

  document.getElementById("openUsersButton").addEventListener("click", () => {
    render();
    error.textContent = "";
    newName.value = "";
    dialog.showModal();
  });
  document.getElementById("closeUserDialog").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  select.addEventListener("change", () => run(() => users.switchTo(select.value)));
  document.getElementById("renameUserForm").addEventListener("submit", (event) => {
    event.preventDefault();
    run(() => users.rename(currentName.value));
  });
  document.getElementById("createUserForm").addEventListener("submit", (event) => {
    event.preventDefault();
    run(() => {
      users.create(newName.value);
      newName.value = "";
    });
  });
  users.subscribe(render);
  render();
})();
