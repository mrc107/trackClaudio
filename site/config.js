// Where the website sends its calls. "/api/rpc" is the worker on the same domain (it holds the key and checks your login),
// so the site never sees a key and moving to another domain needs no change here.
window.DJADMIN = { API_URL: "/api/rpc" };
