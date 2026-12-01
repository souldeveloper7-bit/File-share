package com.yashbuild.flashdrop.nearby;
import org.junit.Test;
import static org.junit.Assert.*;
public class TransferRulesTest {
 @Test public void names(){assertEquals(".._secret.txt",TransferRules.safeName("../secret.txt").replaceFirst("^_","."));assertEquals("file",TransferRules.safeName(".."));assertFalse(TransferRules.safeName("a/b\\c").contains("/"));assertFalse(TransferRules.safeName("a\u202Etxt").contains("\u202E"));assertTrue(TransferRules.safeName("x".repeat(300)).length()<=180);}
 @Test public void sizes(){assertEquals(9_000_000_000L,TransferRules.addSize(4_000_000_000L,5_000_000_000L));assertThrows(ArithmeticException.class,()->TransferRules.addSize(Long.MAX_VALUE,1));assertThrows(IllegalArgumentException.class,()->TransferRules.addSize(1,-1));}
 @Test public void progress(){assertEquals(50,TransferRules.progress(5_000_000_000L,10_000_000_000L));assertEquals(100,TransferRules.progress(Long.MAX_VALUE,1));assertEquals(0,TransferRules.progress(0,0));}
 @Test public void integrity(){assertTrue(TransferRules.complete(0,0));assertFalse(TransferRules.complete(10,9));assertFalse(TransferRules.complete(-1,-1));assertTrue(TransferRules.fits(5_000_000_000L,6_000_000_000L));assertFalse(TransferRules.fits(5,4));}
}
