#!/usr/bin/env node

/**
 * Debug script to test language switch button clickability
 * This simulates what happens in the browser
 */

const http = require('http');

// Fetch the HTML
http.get('http://localhost:5173/', (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    console.log('=== HTML Response ===');
    console.log('Status:', res.statusCode);
    console.log('Content-Type:', res.headers['content-type']);
    console.log('Content length:', data.length);
    
    // Check if language buttons exist in HTML
    const hasLangSwitch = data.includes('title-lang-switch');
    const hasLangBtns = data.includes('lang-btn');
    const hasZhCN = data.includes('zh-CN');
    const hasEnUS = data.includes('en-US');
    
    console.log('\n=== Language Button Check ===');
    console.log('Has title-lang-switch:', hasLangSwitch);
    console.log('Has lang-btn class:', hasLangBtns);
    console.log('Has zh-CN:', hasZhCN);
    console.log('Has en-US:', hasEnUS);
    
    // Extract the title-lang-switch section
    const switchMatch = data.match(/<div[^>]*title-lang-switch[^>]*>[\s\S]*?<\/div>/);
    if (switchMatch) {
      console.log('\n=== Language Switch HTML ===');
      console.log(switchMatch[0]);
    }
    
    // Check for potential z-index or pointer-events issues
    const styleMatch = data.match(/<style[^>]*>[\s\S]*?<\/style>/g);
    if (styleMatch) {
      console.log('\n=== Inline Styles Found ===');
      styleMatch.forEach((style, i) => {
        if (style.includes('pointer-events') || style.includes('z-index')) {
          console.log(`Style block ${i}:`, style.substring(0, 200));
        }
      });
    }
    
    // Check for title-cover z-index
    const coverMatch = data.match(/<img[^>]*title-cover[^>]*>/);
    if (coverMatch) {
      console.log('\n=== Title Cover Image ===');
      console.log(coverMatch[0]);
    }
  });
}).on('error', err => {
  console.error('Error:', err.message);
});
