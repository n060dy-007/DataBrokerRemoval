export function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.hostname.toLowerCase() === 'www.d4t4.win') {
    return Response.redirect(`https://d4t4.win${url.pathname}${url.search}`, 301);
  }
  return context.next();
}
