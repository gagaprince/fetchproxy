const output = document.getElementById('output');
const show = (label, data) => {
  output.textContent = `[${new Date().toLocaleTimeString()}] ${label}\n${typeof data === 'string' ? data : JSON.stringify(data, null, 2)}`;
};

document.getElementById('btn-fetch-get').onclick = async () => {
  const response = await fetch('https://jsonplaceholder.typicode.com/posts/1');
  show('fetch GET', await response.json());
};

document.getElementById('btn-fetch-post').onclick = async () => {
  const response = await fetch('https://jsonplaceholder.typicode.com/posts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'fetch-tools', score: 100 }),
  });
  show('fetch POST', await response.json());
};

document.getElementById('btn-xhr').onclick = () => {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', 'https://jsonplaceholder.typicode.com/users/1');
  xhr.onload = () => show('XHR GET', xhr.responseText);
  xhr.send();
};

document.getElementById('btn-local').onclick = async () => {
  const response = await fetch('http://localhost:9100/api/local');
  show('本地目标', await response.json());
};
