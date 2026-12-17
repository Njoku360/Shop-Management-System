(function () {
  const form = document.getElementById('expenseForm');
  const category = document.getElementById('category');
  const staffBox = document.getElementById('staffBox');
  const staffSelect = document.getElementById('staffId');

  // The attendant box shows only for the Salary category.
  function showStaff() {
    const isSalary = category.value === 'Salary';
    staffBox.classList.toggle('hidden', !isSalary);
    staffSelect.required = isSalary;
    if (!isSalary) staffSelect.value = '';
  }

  category.addEventListener('change', showStaff);
  showStaff();

  // Stops a double tap from sending the form twice.
  let submitting = false;
  form.addEventListener('submit', (event) => {
    if (submitting) {
      event.preventDefault();
      return;
    }
    submitting = true;
    form.querySelector('button[type="submit"]').disabled = true;
  });
})();