// Where the website sends its calls. "/api/rpc" is the worker on the same domain (it holds the key and checks your login),
// so the site never sees a key and moving to another domain needs no change here.
window.DJADMIN = {
  API_URL: "/api/rpc",
  // Address of the djadmin-labels app on the computer where you open this site (https://github.com/mrc107/djadmin-labels).
  // Leave it empty ("") if you do not use it: the Labels button is then hidden.
  LABELS_URL: "http://127.0.0.1:8766",
};
